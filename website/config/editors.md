# 编辑器配置

editorOptions 提供类型级默认值，columns.editorProps 覆盖同名项。text / textarea: maxLength / placeholder；number: min / max / step / precision；select: searchable / multiple / filterOption。

options 为标量数组，或 { label, value, disabled, children } 数组。函数接收 row / search，每次打开重新解析，错误显示重试。

| 参数         | 类型                        | 默认值                   | 行为                                                         |
| ------------ | --------------------------- | ------------------------ | ------------------------------------------------------------ |
| placeholder  | string                      | 文本为空；日期为 format  | 输入提示                                                     |
| maxLength    | number                      | 无限制                   | 文本输入长度                                                 |
| min / max    | number                      | 无                       | 数字范围，编辑与粘贴均检查                                   |
| step         | number                      | 1                        | 加减按钮步长                                                 |
| precision    | number                      | 不处理                   | 数字小数位，裁剪到 0–15                                      |
| format       | string                      | YYYY-MM-DD               | 日期必须各包含一次 YYYY / MM / DD，可改变顺序与分隔符        |
| shortcuts    | false / DateShortcut[]      | 今天、明天、一周后、月底 | 日期面板底部快捷项；false 或空数组关闭，可在列上覆盖全局配置 |
| searchable   | boolean                     | true                     | select / cascader 搜索输入                                   |
| multiple     | boolean                     | false                    | select 多选，值为数组                                        |
| filterOption | (search, option) => boolean | label 忽略大小写包含     | select 过滤，全局配置同样生效                                |

日期键盘：方向键移动 1 天或 1 周，PageUp / PageDown 翻月并裁剪月末，Home / End 到周边界，Enter 确认。级联键盘：上下选择、右键进入、左键返回、Enter 选择叶子。select 多选用 Enter 切换高亮项，Ctrl/Cmd+Enter 或确定按钮提交。

Escape 取消；普通输入框 Tab 保存并移动，弹层按钮保留原生 Tab。异步选项失败显示重试，晚到结果不覆盖新搜索。

## 长文本与多行编辑

普通文本采用就地编辑，输入框与实际单元格等高；合并格覆盖整个可见合并区并保持居中，不再压缩成单行高度。较高的普通行遵循列的对齐设置，滚动时继续限制在表格可见区域内。双击或 F2 编辑原值，Enter / Tab 提交，Escape 取消；文本编辑时 Alt+Enter 在当前光标处插入换行并展开多行编辑器。

`text` 编辑器右侧提供“展开多行编辑”按钮；已有换行、粘贴多行内容或内容超过输入框宽度时自动展开。粘贴会保留换行和当前替换选区，并遵循 maxLength。也可以用 `editor: 'textarea'` 始终打开多行编辑器。多行模式下 Enter / Shift+Enter 换行，Ctrl/Cmd+Enter 保存并下移，Tab 保存并右移；“保存”按钮提交并保持当前格，“取消”或 Escape 放弃草稿。点击编辑器外部仍沿用自动保存和失败保留草稿的规则。

固定行高的普通格、合并格和固定对比行，长文本均以省略号显示，悬停可查看完整内容；自动行高仍正常换行。展开后的编辑框限制在表格可视区域内。横向、纵向和虚拟滚动不会提交或关闭编辑器，源单元格滚出视口后仍保留草稿，继续编辑、保存或取消；删除源记录或切换为只读时关闭编辑器。

## 自定义快捷日期

快捷日期按点击时的本地日期计算，继续使用当前日期列的 `format`，也经过原有校验和撤销历史。`getDate` 接收本地当天零点，必须返回有效的 Date。

```ts
import type { DateShortcut, TableConfig } from 'edit-table';
const shortcuts = [
  { label: '今天', getDate: (today) => today },
  {
    label: '三天后',
    getDate: (today) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3),
  },
] satisfies DateShortcut[];
const config = {
  columns: [{ field: 'date', title: '日期', editable: true, editor: 'date' }],
  editorOptions: { date: { shortcuts } },
} satisfies TableConfig;
void config;
```

[公共类型](/api/types) · [快速开始](/guide/getting-started)

多选 select 与 cascader 保存数组，`valueType` 应省略或设为 `string`，不能配置 number / boolean / date。空值清空为 `[]`。数字步进按钮按十进制精度计算并限制 min/max，非数字输入需要先修正后才能步进。
