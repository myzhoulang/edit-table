# 汇总

summary.items 为 { key, label, compute }，key 唯一。compute 接收 rows / results / context，返回原始有限标量。getSummary 返回冻结值，变化触发 summaryChange。表格底部默认展示真实记录数和所有配置的统计项；汇总栏独立于滚动区，不插入真实记录，也不重复计算分组小计。

## 显示与配置

“统计设置”可勾选记录数和各统计项，全部取消后仍保留设置入口。显示偏好保存在当前表格实例中；修改数据、撤销重做、列显隐、切换主题或仅更新 `label` / `formatter` / `compute` 回调不会重置，仅在 `summary.display` 配置或统计项 `key` 列表变化，或重建实例时恢复配置的初始值。隐藏统计项不会影响计算、`getSummary()` 和提交结果。

| 配置                         | 默认值                               | 说明                                             |
| ---------------------------- | ------------------------------------ | ------------------------------------------------ |
| summary.display              | 启用                                 | 设置为 false 隐藏整个汇总栏                      |
| summary.display.rowCount     | true                                 | 初始是否展示真实记录数，不包含派生行和固定对比行 |
| summary.display.items        | 全部 key                             | 初始展示的统计项，可设为空数组                   |
| summary.display.configurable | true                                 | 是否展示“统计设置”入口                           |
| summary.items[].formatter    | 数字按本地格式展示，其他标量直接展示 | 接收原始值并返回展示字符串，不改变原始统计值     |

不配置 summary 时仍展示记录数。求和、平均、最大值等通过 items.compute 定义；[基础示例](/demos/basic/) 提供数量合计、平均数量和最大数量，可在底部设置中切换。

```ts
import type { TableConfig } from 'edit-table';
type SummaryRow = { id: string; amount: number };
const config = {
  columns: [{ field: 'amount', title: '金额' }],
  summary: {
    display: { rowCount: true, items: ['total'], configurable: true },
    items: [
      {
        key: 'total',
        label: '金额合计',
        compute: ({ rows }) => rows.reduce((sum, row) => sum + row.amount, 0),
        formatter: (value) => `¥${Number(value ?? 0).toFixed(2)}`,
      },
    ],
  },
} satisfies TableConfig<SummaryRow>;
void config;
```

## 增量汇总

`update` 是可选的纯函数回调。第一次创建、整表同步及配置变化仍执行 `compute`；普通编辑和增删行可根据最终计算后的记录差量更新。未声明 update 的项目继续完整计算。撤销重做直接恢复历史快照。

| update 上下文             | 说明                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| previous                  | 该项目上一次的原始汇总标量                                                                      |
| changes                   | 冻结的 `{ rowKey, before?, after? }[]`；包含联动、计算后的最终记录；新增无 before，删除无 after |
| results / previousResults | 本次与上次的派生结果；独立输入变化时 changes 可以为空                                           |
| rows                      | 按需构造的完整冻结快照；读取此字段仍有完整数组的成本                                            |
| context                   | 配置中的业务上下文                                                                              |

```ts
import type { TableConfig } from 'edit-table';
type Item = { id: string; amount: number };
const config = {
  columns: [{ field: 'amount', title: '金额', editable: true, editor: 'number' }],
  summary: {
    items: [
      {
        key: 'amount',
        label: '合计',
        compute: ({ rows }) => rows.reduce((sum, row) => sum + row.amount, 0),
        update: ({ previous, changes }) =>
          Number(previous ?? 0) +
          changes.reduce(
            (delta, change) => delta + (change.after?.amount ?? 0) - (change.before?.amount ?? 0),
            0,
          ),
      },
    ],
  },
} satisfies TableConfig<Item>;
void config;
```

update 必须与 compute 数学等价，返回有限标量；抛错或返回非法值使整个事务回滚。核心无法从任意业务函数推导差量算法，因此不自动替换 compute。精确金额案例使用 BigNumber 的加减法更新十位小数字符串，不进行浮点近似。

[公共类型](/api/types) · [快速开始](/guide/getting-started)
