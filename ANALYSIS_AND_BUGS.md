# EditTable 组件架构分析与潜在 Bug 排查报告（二次复核版）

更新日期：2026-11-01

## 一、组件整体架构分析

EditTable 是一个基于原生 TypeScript 与 CSS 构建的高性能可编辑表格组件库，并提供独立的 React 薄适配层（`@edit-table/react`）。整体设计遵循单向数据流、不可变快照（Immutable Snapshot）与分层解耦原则，核心包运行时仅依赖 `async-validator`，支持 Node/SSR 环境安全导入。

### 1. 核心分层与最新架构演进

| 层级 | 核心文件 | 核心职责与本轮架构演进 |
| --- | --- | --- |
| **模型与状态层 (Model)** | `packages/core/src/model/model.ts`<br>`packages/core/src/model/pipeline.ts`<br>`packages/core/src/model/grouping.ts`<br>`packages/core/src/model/validation.ts`<br>`packages/core/src/model/config.ts` | 负责配置拓扑校验、多级分组树（新增 `allocateId` 全局唯一分组 ID 分配器与冲突回退机制）、字段联动、派生行与汇总差量计算、原子事务与历史栈。本轮强化了增量校验覆盖范围（纳入联动列、计算列与去重关联行）以及 `dataChange` 事件中的 `recordChanges` 差量。 |
| **视图与度量层 (View)** | `packages/core/src/view/view.ts`<br>`packages/core/src/view/rows.ts`<br>`packages/core/src/view/metrics.ts`<br>`packages/core/src/view/columns.ts` | 将模型快照投影为视觉行（`VisualRow`）与合并跨度（`Span`），通过块级 Fenwick 树（块大小 256）管理行高与偏移二分查找，支持结构增删时的行段拼接（`splice`）与列宽余量分配。 |
| **DOM 渲染与虚拟化层 (DOM)** | `packages/core/src/dom/renderer.ts`<br>`packages/core/src/dom/table.ts`<br>`packages/core/src/dom/toolbar.ts`<br>`packages/core/src/styles/style.css` | 采用双表共享 `colgroup` 结构，引入 `.et-body-shell` 与独立的 `.et-horizontal-scroll` 横向滚动条，使表头表与主体表在同一渲染帧内通过 `translateX` 同步位移，彻底消除浏览器原生异步横滚合成导致的固定列抖动；新增 `popupOrigin` 固定定位探针以兼容 `transform`/`filter` 宿主容器；将全表错误与待校验状态预索引为按单元格/按行的 `Map`，消除滚动时的线性扫描。 |
| **交互与编辑器层 (Interactions & Editors)** | `packages/core/src/dom/interactions.ts`<br>`packages/core/src/dom/editors.ts`<br>`packages/core/src/utils/clipboard.ts` | 支持类 Excel 选区与键盘导航、多选/级联 JSON 数组剪贴板无损往返、十进制精度步进控制、外部滚动自动关闭菜单与刷新编辑器定位，以及外部点击时异步保存失败后的选区恢复。 |
| **框架适配层 (React Adapter)** | `packages/react/src/index.ts` | 通过 `dataVersion` 显式控制外部数据源同步，并基于独立 `span` 容器与 React `createPortal` 实现自定义单元格渲染器与虚拟滚动节点池的安全解耦。 |

---

## 二、首轮 18 项 Bug 修复情况核验

经逐文件比对源码与新增回归测试（`packages/core/test/model/analysis-regressions.test.ts`、`packages/core/test/dom/analysis-regressions.test.ts`），首轮报告中的 **18 项问题均已针对性修改并补充了回归用例**：

| 编号 | 首轮问题描述 | 核验状态 | 修复实现摘要 |
| --- | --- | --- | --- |
| **Bug 1** | 派生行 `input` 配置 `default` 后无法清空或自动回弹 | **已修复** | `pipeline.ts:171, 179-181` 改用 `saved ? saved.value : (cell.default ?? null)` 区分“未保存”与“显式清空为 `null`/`''`”，并统一快慢路径的 `retained` 保留条件。 |
| **Bug 2** | `renameFields` 分组列多行粘贴被末行覆盖且 $O(M^2)$ 放大 | **已修复** | `model.ts:303-354` 改用 `byKey.get`（$O(1)$）与分组二分查找，按 `[group.key, group.id, field]` 去重展开；同组粘贴冲突值时直接返回 `conflicting-values` 拒绝。 |
| **Bug 3** | `avg` / `min` / `max` 将 `null` / `""` 转为 `0` 参与计算 | **已修复** | `pipeline.ts:207-214` 在 `map(Number)` 前显式过滤掉 `null`、`undefined`、`''` 和 `boolean`。 |
| **Bug 4** | `rowHeight: 'auto'` 下 `lastStart = -1` 导致合并层全表挂载 | **已修复** | `renderer.ts:698-703` 将 `lastStart = -1` 移入 `queueMicrotask` 内部，避免当前帧 `renderOverlays()` 从第 0 行开始全量渲染合并块。 |
| **Bug 5** | 编辑校验失败时点击表外导致选区被提前清空 | **已修复** | `interactions.ts:914-927` 在 `editors.save()` 返回 `false` 且期间无新选区产生时，自动恢复 `previousSelection`。 |
| **Bug 6** | 增量校验遗漏联动/计算/去重关联行，清空错误未派发事件 | **已修复** | `model.ts:249, 492-549` 将 `actualChanges`、动态规则列及 `deduplication` 新旧值关联行纳入校验，并在 `commit()` 清空非空 `errors` 时派发 `validationChange`。 |
| **Bug 7** | 多级分组不同父组下相同 `idField` 子组 ID 冲突 | **已修复** | `grouping.ts:30-53, 80-115` 引入 `allocateId` 与 `reservedIds` 保证同层 `group.id` 全局唯一，并在复用子树发生 ID 偏移时回退完整重建（注：`0` 仍按未指定处理，已由测试锁定契约）。 |
| **Bug 8** | `.et-merged-cell` 缺失 `render`、`comment`、`et-validating`、`et-diff` 与溢出提示 | **已修复** | `renderer.ts:893-956, 968-981, 1304-1315` 为合并层补齐了自定义渲染与 `cleanup`、批注、校验中状态、对比差异高亮及 `renderer.content(cell)` 溢出检测。 |
| **Bug 9** | 复用 `td` 转为纵向合并占位格时残留旧类名与属性 | **已修复** | `renderer.ts:596-600` 在循环开头统一重置 `td.className = 'et-cell'` 并移除 `aria-invalid`、`aria-busy`、`title` 和 `data-tooltip`。 |
| **Bug 10** | `cascader` 与多选 `select` 数组值与派生行/剪贴板不兼容 | **已修复** | `config.ts:182-191` 在配置阶段禁止派生输入使用多选/级联编辑器；`clipboard.ts:62` 与 `validation.ts:42-60` 支持 JSON 数组格式的 TSV/HTML 剪贴板往返与校验。 |
| **Bug 11** | `position: fixed` 在 `transform` 容器或外层滚动时错位 | **已修复** | `renderer.ts:124-143` 新增 `popupOrigin` 探针函数 `placePopup` 补偿包含块偏移与缩放；`table.ts:407` 与 `interactions.ts:930` 监听外部滚动刷新或关闭浮层。 |
| **Bug 12** | 横向滚动或跨行合并格部分滚出时编辑器可见性判断不准 | **已修复** | `renderer.ts:1316-1330` 新增 `renderer.visible(cell)`，综合判断合并跨度底边 `span.end` 及左右固定列裁剪边界。 |
| **Bug 13** | `number` 编辑器步进按钮浮点精度溢出且未限制 `min`/`max` | **已修复** | `editors.ts:340-366` 按十进制小数位 `toFixed` 消除尾差，并应用 `props.min` / `props.max` 约束与非法输入错误提示。 |
| **Bug 14** | 编辑器打开期间再次双击同格导致保存重开 | **已修复** | `editors.ts:261-264` 改为按值比较 `current.cell.row === cell.row && current.cell.col === cell.col`，同格直接聚焦输入框并保持光标。 |
| **Bug 15** | 空表配置多个表级 `derivedRows` 时跳过排序 | **已修复** | `view/rows.ts:43-48` 移除 `if (state.entries.length)` 限制，空表时按 `b.priority - a.priority` 保证 `before-group` 在 `after-group` 之前。 |
| **Bug 16** | 滚动时逐行拼接全表错误与锁定行数组导致 $O(R \times E)$ 退化 | **已修复** | `renderer.ts:512-542` 新增 `syncStatus()` 将错误与待校验状态预索引为 `errorsByCell`、`errorStamps`、`pendingStamps`，并新增 `model.getLocked()` 直接返回 `ReadonlySet`。 |
| **Bug 17** | `rowNumbers: false` 时固定行操作按钮浮动挤压与横滚消失 | **已修复** | `renderer.ts:1141-1160` 在 `rowNumbers: false` 时将固定行定位与取消按钮挂载到表头 `.et-pinned-manager` 的 `.et-pinned-entry` 中。 |
| **Bug 18** | 结构操作与 Undo/Redo 触发 `dataChange` 时 `changes` 为空 | **已修复** | `model.ts:257-290` 在 `changes` 为空时自动对比前后快照生成 `cellChanges` 与带前后下标的 `recordChanges`。 |

---

## 三、二次深度排查：新引入的回归风险与残余边界缺陷

在首轮修改引入的新机制（如独立横向滚动条 `.et-horizontal-scroll`、全捕获 `scroll` 监听、`commit` 自动差量推导、`popupOrigin` 缩放换算等）基础上，二次走查发现以下 **9 项新的边界问题与潜在隐患**（无 P0 级阻断缺陷，包含 5 项 P1 级交互/性能隐患与 4 项 P2 级边界缺陷）：

### 1. 中危交互与性能隐患 (P1)

#### 问题 1：单格编辑期间 `commit()` 提前同步广播 `validationChange({ errors: [] })`，引发外部错误状态闪烁
- **位置**：`packages/core/src/model/model.ts:238-250` 与 `491-565`
- **原因分析**：
  当表格中已存在校验错误（如第 1 行有错）时，用户编辑第 2 行触发 `write()`：
  1. `write()` 先调用同步的 `apply()` -> `commit()`；
  2. `commit()` 第 238-250 行将 `errors` 置为 `[]`，并因为 `hadErrors === true` **同步派发一次 `validationChange({ errors: [] })`**；
  3. 几毫秒后，`write()` 完成对第 2 行的异步 `validateCell`，将未触及的第 1 行旧错误合并回来，**再次派发 `validationChange({ errors: [第1行错误] })`**。
  这会导致外部监听 `validationChange` 的宿主组件在每次单格编辑时都收到一次虚假的“错误全部清零”事件。
- **修复建议**：为 `commit()` 增加参数或区分调用来源；当由 `write()` 触发时，不清空非 `touched` 行的已有错误，也不在 `commit()` 内提前广播空错误列表，统一由 `write()` 在增量校验完成后广播。

#### 问题 2：大表（如 10 万行）在靠前位置增删行时，`commit()` 生成全量平移行的 `recordChanges` 并递归 `freeze` 导致 $O(N)$ 停顿
- **位置**：`packages/core/src/model/model.ts:257-290` 与 `packages/core/src/commands/events.ts:21`
- **原因分析**：
  当宿主监听了 `dataChange`（例如 `@edit-table/react` 默认始终监听 `dataChange`）时，在 100,000 行表格的第 0 行执行 `insertRowAbove` 或 `deleteRows`：
  1. `commit()` 遍历全部 100,000 个 `rowKey`；
  2. 对于第 1 ~ 99,999 行，虽然行数据对象未变（`oldRow === newRow`），但因为下标偏移了 1（`beforeIndex !== afterIndex`），第 269 行 `if (oldRow === newRow && beforeIndex === afterIndex) continue;` 不会跳过它们；
  3. 结果 `recordChanges` 数组被推入 **100,000 个新对象**，紧接着 `bus.emit` 调用 `freeze(event)` 对这 100,000 个对象逐一递归执行 `Object.freeze`，同时强制物化 `state.rows` 全表数组，造成明显的主线程阻塞。
- **修复建议**：`recordChanges` 仅收集记录引用变化（`oldRow !== newRow`）或增删（`beforeIndex === undefined || afterIndex === undefined`）的行；单纯因前序增删导致的下标平移无需逐行构造对象。

#### 问题 3：改用独立 `.et-horizontal-scroll` 并禁用正文原生横滚后，移动端/触屏设备无法在表格内容区左右滑动
- **位置**：`packages/core/src/styles/style.css:203-225`、`packages/core/src/dom/renderer.ts:1085-1102`、`packages/core/src/dom/interactions.ts:681-695`
- **原因分析**：
  本轮将 `.et-body-viewport` 改为 `overflow-x: hidden`、`.et-body-canvas` 改为 `overflow: clip`，桌面端通过监听 `wheel` 事件将水平滚轮增量转发给 `.et-horizontal-scroll`。但在触屏设备（手机、平板）上，手指在表格正文区左右划动产生的是 `touch` / `pointer` 事件而非 `wheel` 事件，且 `interactions.ts:686` 在 `pointerdown` 时立即调用了 `event.preventDefault()` 进入框选拖拽，导致触屏用户无法在正文区左右滑动浏览宽表，只能拖动底部 12px 高的滚动条。
- **修复建议**：在 `pointerdown` / `pointermove` 中区分 `event.pointerType === 'touch'`（或监听 `touchstart` / `touchmove`），支持触屏单指平移驱动 `renderer.scrollBy(dx, dy)`。

#### 问题 4：`document` 捕获阶段的 `scroll` 监听未排除菜单自身滚动，导致多列/长菜单内部滚动时菜单直接关闭
- **位置**：`packages/core/src/dom/interactions.ts:930-939` 与 `packages/core/src/dom/table.ts:407-416`
- **原因分析**：
  1. `interactions.ts:930-939` 在 `document` 上注册了 `{ capture: true }` 的 `scroll` 监听，一旦触发即移除 `menu`、`.et-toolbar-menu` 和 `.et-merge-preview`。由于 `scroll` 在捕获阶段会拦截文档内任意子元素的滚动，当 `.et-toolbar-menu`（如列数较多时的“设置显示列”菜单）或 `.et-context-menu` 出现内部滚动条且用户滚动菜单内容时，菜单会被立即移除。
  2. `table.ts:407-416` 的捕获 `scroll` 监听仅排除了 `renderer.root.contains(event.target)`；当配置了外部 `getPopupContainer` 时，用户在 `select` / `cascader` 的下拉面板 `.et-editor-dropdown` 内滚动选项，会不断误触发 `editors.refresh()`。
- **修复建议**：
  - 在 `interactions.ts:930` 中检查 `if (event.target instanceof Node && renderer.popup.contains(event.target)) return;`；
  - 在 `table.ts:409` 中补充 `&& !(event.target instanceof Node && renderer.popup.contains(event.target))`。

#### 问题 5：自动纵向分组合并列（`merges.vertical`）中非首行产生校验错误时，`.et-merged-cell` 不显示错误状态
- **位置**：`packages/core/src/dom/renderer.ts:606-610, 931-932` 与 `packages/core/src/model/model.ts:535-541, 694-700`
- **原因分析**：
  `covered` 集合仅排除了手动合并（`ManualMerge`）的非首行，未排除分组合并（`merges.vertical`）的非首行。当分组合并列配置了动态规则 `rules: (value, row) => ...` 或带 `when(row)` 的 `deduplication`，且校验错误发生在组内非首行（如 `span.start + 1`）时：
  - `renderRow()` 因 `span.end > span.start` 将组内所有行的 `<td>` 作为空占位格跳过；
  - `renderOverlays()` 第 931 行仅检查合并块首行 `target({ row: span.start, col: span.col })` 的错误；
  导致 `validate()` 返回失败并滚动到该行，但合并单元格上没有任何红色错误标记或提示。
- **修复建议**：在 `renderOverlays()` 中遍历或索引 `span.start .. span.end` 范围内该列的所有行目标，只要组内任一行在该列存在错误，即在 `.et-merged-cell` 上展示首个错误状态。

---

### 2. 低危边界缺陷 (P2)

#### 问题 6：对 `select` 或 `cascader` 单元格按 `Backspace` 打开空白草稿后按 `Enter` 提交，无法清空原值
- **位置**：`packages/core/src/dom/interactions.ts:851-855` 与 `packages/core/src/dom/editors.ts:95-99, 295`
- **原因分析**：
  按 `Backspace` 时调用 `editors.start(selection.active, '')` 打开空白草稿，但 `editors.ts:295` 仍将 `session.value` 初始化为单元格旧值 `renderer.value(cell)`。由于 `save()` 对 `select` / `cascader` 读取的是 `session.value` 而非 `session.input.value`，用户按 `Backspace` 后直接按 `Enter` 或失焦提交时，旧值会被原样写回，无法清空。
- **修复建议**：当 `initial === ''` 时，将 `select` / `cascader` 的 `session.value` 初始化为空值（多选/级联为 `[]`，单选为 `''`）。

#### 问题 7：宿主容器存在 CSS `scale` 缩放时，编辑器宽高将已缩放的 `rect` 与未缩放常量 `40` / `80` 混算
- **位置**：`packages/core/src/dom/renderer.ts:1256-1276` 与 `packages/core/src/dom/editors.ts:53-70`
- **原因分析**：
  `renderer.rect(cell)` 返回的 `rect.width` 和 `rect.height` 已乘上 `scaleX` / `scaleY`，而 `editors.ts:55-56` 直接执行 `height = Math.min(40, rect.height)`、`width = Math.max(80, rect.width)`，随后第 61-63 行又执行 `width / scaleX`、`height / scaleY`。当 `scaleY > 1`（如 `scale(1.5)`）时，`rect.height` 先被 `40` 截断再除以 `1.5`，导致编辑框高度缩水；当 `scaleX < 1` 时，`rect.width` 先被 `80` 抬升再除以 `scaleX`，导致编辑框过宽。
- **修复建议**：先计算未缩放宽高 `rawW = rect.width / scaleX`、`rawH = rect.height / scaleY`，再与 `80`、`40` 取极值后直接赋给 `style.width` / `style.height`。

#### 问题 8：`config.ts` 校验派生输入列时仅按 `col.field` 查找，若 `derivedRows.cells` 使用 `col.key` 会抛出空指针异常，且 `setDerivedValue` 命令未调用 `normalizeValue`
- **位置**：`packages/core/src/model/config.ts:181-185`、`packages/core/src/model/model.ts:343-359`、`packages/core/src/dom/editors.ts:90-99`
- **原因分析**：
  1. `config.ts:181` 的 `reference(field)` 允许 `derivedRows.cells` 的键名匹配 `col.field` 或 `col.key`；但第 183 行 `const column = input.columns.find((item) => item.field === field)!;` 只按 `item.field` 查找。若配置使用了 `col.key`，`column` 为 `undefined`，读取 `column.editorProps` 会直接报错。应改为 `item.field === field || item.key === field`。
  2. `editors.ts:95-99` 保存派生输入格时将宿主列的 `column?.valueType` 传给 `normalizeValue`；若宿主列声明了 `valueType: 'string'` 而派生输入格声明了 `editor: 'number'`，`normalizeValue` 会因 `column.valueType` 优先而将其当成字符串处理。
  3. 通过 `executeCommand('setDerivedValue', ...)` 直接写入派生输入值时，`model.ts:343` 未经过 `normalizeValue` 归一化。

#### 问题 9：固定对比行（`pinned`）渲染带有横向跨列（`rowRules` 或派生行 `labelColumn` 跨列）的行时未设置 `colSpan`
- **位置**：`packages/core/src/dom/renderer.ts:1166-1177`
- **原因分析**：
  `renderPinned()` 遍历 `view.columns` 时未像 `renderRow()` 那样检查 `const span = view.spanOf({ row: info.viewIndex, col: index })` 并跳过 `span?.kind === 'layout' && index > span.col`，也未设置 `td.colSpan = span.colSpan`，导致横向合并单元格的文本在固定对比区的被覆盖列中重复显示。
