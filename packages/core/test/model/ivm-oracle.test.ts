import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DerivedValue, Row, TableConfig } from '../../src/types';
import { createController, type ModelController } from '../../src/model/model';
import { createView, type ViewModel } from '../../src/view/view';
import { clone } from '../../src/utils/immutable';

type TestModel = {
  // Tracks approximate count for fast preconditions only; oracle is rebuilt from live state.
  rows: number;
};

type RealSystem = {
  controller: ModelController<Row>;
  view: ViewModel<Row>;
  config: TableConfig<Row>;
};

function makeConfig(): TableConfig<Row> {
  return {
    columns: [
      { field: 'id', title: 'ID' },
      { field: 'g1', title: '一级', editable: true },
      { field: 'g2', title: '二级', editable: true },
      { field: 'val', title: '值', editable: true },
      { field: 'doubled', title: '双倍' },
      { field: 'groupSum', title: '组和' },
      { field: 'note', title: '备注', editable: true },
    ],
    groups: [
      { key: 'g1', fields: ['g1'], idField: 'g1Id' },
      { key: 'g2', fields: ['g2'] },
    ],
    merges: {
      vertical: [{ column: 'g1', by: 'g1' }],
    },
    manualMerge: {
      rules: [{ column: 'note', rowKinds: ['record'] }],
    },
    calculations: [
      {
        id: 'row-double',
        scope: 'row',
        reads: ['val'],
        writes: ['doubled'],
        compute: ({ row }) => {
          const v = row.val;
          if (v === null || v === undefined || v === '' || typeof v === 'boolean')
            return { doubled: null };
          const n = Number(v);
          return { doubled: Number.isFinite(n) ? n * 2 : null };
        },
      },
      {
        id: 'group-sum',
        scope: { group: 'g1' },
        reads: ['doubled'],
        writes: ['groupSum'],
        compute: ({ rows }) => {
          let sum = 0;
          for (const row of rows) {
            const n = Number(row.doubled);
            if (typeof row.doubled === 'number' && Number.isFinite(n)) sum += n;
          }
          return { groupSum: sum };
        },
      },
    ],
    derivedRows: [
      {
        id: 'child-sub',
        level: 'g2',
        position: 'after-group',
        labelColumn: 'id',
        label: ({ group }) => `小计-${String(group.values.g2 ?? '')}`,
        cells: {
          val: { type: 'aggregate', agg: 'sum' },
          doubled: { type: 'aggregate', agg: 'avg' },
          groupSum: { type: 'aggregate', agg: 'min' },
          g2: { type: 'aggregate', agg: 'max', of: 'val' },
          note: { type: 'aggregate', agg: 'count' },
          g1: { type: 'input', field: 'adj', default: 0, editor: 'number' },
        },
      },
      {
        id: 'parent-sub',
        level: 'g1',
        position: 'after-group',
        labelColumn: 'id',
        label: (ctx) => {
          const childAdj = ctx.results
            .filter((r) => r.ruleKey === 'child-sub')
            .reduce((sum, r) => sum + (Number(r.values.g1) || 0), 0);
          return `父计-${childAdj}`;
        },
        cells: {
          val: { type: 'aggregate', agg: 'sum' },
          g1: {
            type: 'aggregate',
            agg: (_rows, ctx) =>
              ctx.results
                .filter((r) => r.ruleKey === 'child-sub')
                .reduce((sum, r) => sum + (Number(r.values.g1) || 0), 0),
          },
          note: {
            type: 'compute',
            fn: (ctx) =>
              ctx.results.filter((r) => r.ruleKey === 'child-sub').length +
              (Number(ctx.inputs.parentBonus) || 0),
          },
          doubled: { type: 'input', field: 'parentBonus', default: 1, editor: 'number' },
        },
      },
      {
        id: 'table-total',
        level: 'table',
        position: 'after-group',
        labelColumn: 'id',
        label: (ctx) =>
          `总计:${ctx.results.filter((r) => r.ruleKey === 'child-sub' && Number(r.values.g1) !== 0).length}`,
        visible: (ctx) =>
          ctx.results.every((r) => r.ruleKey !== 'child-sub' || Number(r.values.g1) !== -99),
        cells: {
          val: { type: 'aggregate', agg: 'sum' },
          g1: {
            type: 'aggregate',
            agg: (_rows, ctx) =>
              ctx.results
                .filter((r) => r.ruleKey === 'child-sub')
                .reduce((sum, r) => sum + (Number(r.values.g1) || 0), 0),
          },
          note: {
            type: 'compute',
            fn: (ctx) =>
              ctx.results
                .filter((r) => r.ruleKey === 'parent-sub')
                .reduce((sum, r) => sum + (Number(r.values.note) || 0), 0),
          },
        },
      },
    ],
    summary: {
      items: [
        {
          key: 'sumFull',
          label: '全量求和',
          compute: ({ rows }) =>
            rows.reduce((sum, row) => {
              const v = row.val;
              if (v === null || v === undefined || v === '' || typeof v === 'boolean') return sum;
              const n = Number(v);
              return Number.isFinite(n) ? sum + n : sum;
            }, 0),
        },
        {
          key: 'sumCount',
          label: '差量计数',
          compute: ({ rows }) => rows.length,
          update: ({ previous, changes }) => {
            let count = Number(previous ?? 0);
            for (const change of changes) {
              if (!change.before && change.after) count++;
              else if (change.before && !change.after) count--;
            }
            return count;
          },
        },
      ],
    },
  };
}

function initialRows(): Row[] {
  return [
    { id: 'r1', g1: 'A', g2: 'x', val: 10, note: 'n1' },
    { id: 'r2', g1: 'A', g2: 'x', val: 20, note: 'n2' },
    { id: 'r3', g1: 'A', g2: 'y', val: 5, note: 'n3' },
    { id: 'r4', g1: 'B', g2: 'x', val: 1, note: 'n4' },
  ];
}

function assertMatchesOracle(real: RealSystem): void {
  const { controller, config } = real;
  const nextView = createView(
    controller.getState(),
    config,
    new Set(),
    new Map(),
    40,
    controller.getMerges(),
    real.view,
  );
  real.view = nextView;

  const oracle = createController<Row>({
    config,
    rowKey: 'id',
    dataSource: clone([...controller.api.getDataSource()]),
    derivedValues: clone([...controller.api.getDerivedValues()]) as DerivedValue[],
  });
  const liveState = controller.getState();
  const oracleState = oracle.getState();

  expect(liveState.rows).toEqual(oracleState.rows);
  expect(liveState.tree.roots).toEqual(oracleState.tree.roots);
  expect(liveState.tree.nodes).toEqual(oracleState.tree.nodes);
  expect(liveState.tree.paths).toEqual(oracleState.tree.paths);
  expect(liveState.results).toEqual(oracleState.results);
  expect(liveState.values).toEqual(oracleState.values);
  expect(liveState.summary).toEqual(oracleState.summary);

  const freshView = createView(
    oracleState,
    config,
    new Set(),
    new Map(),
    40,
    controller.getMerges(),
  );
  expect(nextView.rows).toEqual(freshView.rows);
  expect(nextView.spans).toEqual(freshView.spans);
  expect(nextView.metrics.total()).toBe(freshView.metrics.total());

  oracle.api.destroy();
}

const valArb = fc.oneof(
  fc.constantFrom(0, 1, -5, 10, 0.1, 0.2, 0.3, 1e16, -1e16, true, false, null, ''),
  fc.integer({ min: -50, max: 50 }),
);

const groupArb = fc.constantFrom('A', 'B', 'C');

class EditCellCommand implements fc.AsyncCommand<TestModel, RealSystem> {
  constructor(
    readonly rowPick: number,
    readonly field: 'g1' | 'g2' | 'val' | 'note',
    readonly value: unknown,
  ) {}
  check(): boolean {
    return true;
  }
  async run(m: TestModel, r: RealSystem): Promise<void> {
    const entries = r.controller.getState().entries;
    if (!entries.length) return;
    const entry = entries[this.rowPick % entries.length]!;
    await r.controller.write(
      [{ target: { kind: 'record', rowKey: entry.key, field: this.field }, value: this.value }],
      'edit',
    );
    m.rows = r.controller.getState().entries.length;
    assertMatchesOracle(r);
  }
  toString(): string {
    return `edit(${this.rowPick}, ${this.field}, ${JSON.stringify(this.value)})`;
  }
}

class SetDerivedInputCommand implements fc.AsyncCommand<TestModel, RealSystem> {
  constructor(
    readonly ruleKey: 'child-sub' | 'parent-sub',
    readonly pick: number,
    readonly value: number | null,
  ) {}
  check(): boolean {
    return true;
  }
  async run(m: TestModel, r: RealSystem): Promise<void> {
    const candidates = r.controller
      .getState()
      .results.filter((row) => row.ruleKey === this.ruleKey);
    if (!candidates.length) return;
    const target = candidates[this.pick % candidates.length]!;
    const field = this.ruleKey === 'child-sub' ? 'adj' : 'parentBonus';
    await r.controller.handleCommand('setDerivedValue', {
      ruleKey: target.ruleKey,
      groupKey: target.groupKey,
      field,
      value: this.value,
    });
    m.rows = r.controller.getState().entries.length;
    assertMatchesOracle(r);
  }
  toString(): string {
    return `setDerived(${this.ruleKey}, ${this.pick}, ${JSON.stringify(this.value)})`;
  }
}

class InsertRowCommand implements fc.AsyncCommand<TestModel, RealSystem> {
  constructor(
    readonly where: 'insertRowAbove' | 'insertRowBelow',
    readonly rowPick: number,
    readonly g1: string,
    readonly g2: string,
    readonly val: unknown,
  ) {}
  check(): boolean {
    return true;
  }
  async run(m: TestModel, r: RealSystem): Promise<void> {
    const entries = r.controller.getState().entries;
    const key = entries.length ? entries[this.rowPick % entries.length]!.key : undefined;
    await r.controller.handleCommand(this.where, {
      rowKeys: key ? [key] : [],
      rows: [{ g1: this.g1, g2: this.g2, val: this.val, note: 'ins' }],
    });
    m.rows = r.controller.getState().entries.length;
    assertMatchesOracle(r);
  }
  toString(): string {
    return `${this.where}(${this.rowPick}, ${this.g1}/${this.g2}, ${JSON.stringify(this.val)})`;
  }
}

class DeleteRowsCommand implements fc.AsyncCommand<TestModel, RealSystem> {
  constructor(
    readonly startPick: number,
    readonly count: number,
  ) {}
  check(): boolean {
    return true;
  }
  async run(m: TestModel, r: RealSystem): Promise<void> {
    const entries = r.controller.getState().entries;
    if (!entries.length) return;
    const start = this.startPick % entries.length;
    const rowKeys = entries.slice(start, start + this.count).map((e) => e.key);
    await r.controller.handleCommand('deleteRows', { rowKeys });
    m.rows = r.controller.getState().entries.length;
    assertMatchesOracle(r);
  }
  toString(): string {
    return `delete(${this.startPick}, ${this.count})`;
  }
}

class DuplicateRowsCommand implements fc.AsyncCommand<TestModel, RealSystem> {
  constructor(readonly rowPick: number) {}
  check(): boolean {
    return true;
  }
  async run(m: TestModel, r: RealSystem): Promise<void> {
    const entries = r.controller.getState().entries;
    if (!entries.length) return;
    const key = entries[this.rowPick % entries.length]!.key;
    await r.controller.handleCommand('duplicateRows', { rowKeys: [key] });
    m.rows = r.controller.getState().entries.length;
    assertMatchesOracle(r);
  }
  toString(): string {
    return `duplicate(${this.rowPick})`;
  }
}

class HistoryCommand implements fc.AsyncCommand<TestModel, RealSystem> {
  constructor(readonly action: 'undo' | 'redo') {}
  check(): boolean {
    return true;
  }
  async run(m: TestModel, r: RealSystem): Promise<void> {
    await r.controller.handleCommand(this.action, undefined);
    m.rows = r.controller.getState().entries.length;
    assertMatchesOracle(r);
  }
  toString(): string {
    return this.action;
  }
}

class MergeCommand implements fc.AsyncCommand<TestModel, RealSystem> {
  constructor(
    readonly action: 'mergeCells' | 'unmergeCells',
    readonly startPick: number,
  ) {}
  check(): boolean {
    return true;
  }
  async run(m: TestModel, r: RealSystem): Promise<void> {
    const entries = r.controller.getState().entries;
    if (entries.length < 2) return;
    const start = this.startPick % (entries.length - 1);
    const rowKeys = [entries[start]!.key, entries[start + 1]!.key];
    await r.controller.handleCommand(this.action, { field: 'note', rowKeys });
    m.rows = r.controller.getState().entries.length;
    assertMatchesOracle(r);
  }
  toString(): string {
    return `${this.action}(${this.startPick})`;
  }
}

describe('IVM 差分预言机（fast-check Model-Based Testing）', () => {
  it('任意随机命令序列下增量投影、派生行、汇总与视图拼接等价于全量重建', async () => {
    const allCommands = [
      fc
        .tuple(
          fc.integer({ min: 0, max: 20 }),
          fc.constantFrom<'g1' | 'g2' | 'val' | 'note'>('g1', 'g2', 'val', 'note'),
          valArb,
        )
        .map(([pick, field, value]) => new EditCellCommand(pick, field, value)),
      fc
        .tuple(
          fc.constantFrom<'child-sub' | 'parent-sub'>('child-sub', 'parent-sub'),
          fc.integer({ min: 0, max: 10 }),
          fc.constantFrom<number | null>(0, 1, 5, -2, -99, null),
        )
        .map(([ruleKey, pick, value]) => new SetDerivedInputCommand(ruleKey, pick, value)),
      fc
        .tuple(
          fc.constantFrom<'insertRowAbove' | 'insertRowBelow'>('insertRowAbove', 'insertRowBelow'),
          fc.integer({ min: 0, max: 20 }),
          groupArb,
          fc.constantFrom('x', 'y'),
          valArb,
        )
        .map(([where, pick, g1, g2, val]) => new InsertRowCommand(where, pick, g1, g2, val)),
      fc
        .tuple(fc.integer({ min: 0, max: 20 }), fc.integer({ min: 1, max: 2 }))
        .map(([start, count]) => new DeleteRowsCommand(start, count)),
      fc.integer({ min: 0, max: 20 }).map((pick) => new DuplicateRowsCommand(pick)),
      fc.constantFrom<'undo' | 'redo'>('undo', 'redo').map((op) => new HistoryCommand(op)),
      fc
        .tuple(
          fc.constantFrom<'mergeCells' | 'unmergeCells'>('mergeCells', 'unmergeCells'),
          fc.integer({ min: 0, max: 20 }),
        )
        .map(([op, start]) => new MergeCommand(op, start)),
    ];

    await fc.assert(
      fc.asyncProperty(fc.commands(allCommands, { maxCommands: 20 }), async (cmds) => {
        const config = makeConfig();
        const controller = createController<Row>({
          config,
          rowKey: 'id',
          dataSource: initialRows(),
        });
        const real: RealSystem = {
          controller,
          config,
          view: createView(controller.getState(), config, new Set(), new Map(), 40, []),
        };
        const model: TestModel = { rows: initialRows().length };
        try {
          await fc.asyncModelRun(() => ({ model, real }), cmds);
        } finally {
          controller.api.destroy();
        }
      }),
      { numRuns: 50, endOnFailure: true },
    );
  });
});
