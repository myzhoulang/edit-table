// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, createRef, StrictMode, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EditTable, type EditTableProps } from '../src/index';
import type { TableConfig, TableInstance } from 'edit-table';
type TestRow = { id: string; name: string };
let root: Root, host: HTMLElement;
const config: TableConfig<TestRow> = {
  columns: [{ field: 'name', title: '名称', editable: true }],
};
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render(
  props: EditTableProps<TestRow>,
  ref: React.RefObject<TableInstance<TestRow> | null>,
): Promise<void> {
  await act(async () => {
    root.render(
      createElement(StrictMode, null, createElement(EditTable<TestRow>, { ...props, ref })),
    );
  });
}
describe('React 薄适配', () => {
  it('StrictMode 双挂载清理旧实例，卸载无 DOM 或 popup 残留', async () => {
    const ref = createRef<TableInstance<TestRow>>(),
      instances: TableInstance<TestRow>[] = [];
    const popup = document.createElement('aside');
    document.body.append(popup);
    await render(
      {
        config,
        dataSource: [{ id: '1', name: '初始' }],
        options: { rowKey: 'id', getPopupContainer: () => popup },
        onReady: (table) => {
          instances.push(table);
        },
      },
      ref,
    );
    expect(instances).toHaveLength(2);
    expect(document.querySelectorAll('.edit-table')).toHaveLength(1);
    expect((await instances[0]!.executeCommand('undo')).code).toBe('destroyed');
    expect(ref.current).toBe(instances[1]);
    await act(async () => root.unmount());
    expect(ref.current).toBeNull();
    expect(popup.children).toHaveLength(0);
    popup.remove();
    root = createRoot(host);
  });
  it('普通重渲染保留编辑和历史，dataVersion 变化才同步外部数据', async () => {
    const ref = createRef<TableInstance<TestRow>>();
    const props: EditTableProps<TestRow> = {
      config,
      dataSource: [{ id: '1', name: '初始' }],
      dataVersion: 1,
      options: { rowKey: 'id' },
    };
    await render(props, ref);
    await act(async () => {
      ref.current!.updateFields([{ rowKey: '1', fields: { name: '本地修改' } }]);
    });
    await render({ ...props, dataSource: [{ id: '1', name: '外部修改' }] }, ref);
    expect(ref.current!.getDataSource()[0]!.name).toBe('本地修改');
    expect(ref.current!.getCommandState('undo').enabled).toBe(true);
    await render({ ...props, dataVersion: 2, dataSource: [{ id: '1', name: '外部修改' }] }, ref);
    expect(ref.current!.getDataSource()[0]!.name).toBe('外部修改');
    expect(ref.current!.getCommandState('undo').enabled).toBe(false);
  });
  it('配置失败保留有效界面并通知宿主', async () => {
    const ref = createRef<TableInstance<TestRow>>(),
      onConfigError = vi.fn();
    const props = { config, dataSource: [{ id: '1', name: '初始' }], onConfigError };
    await render(props, ref);
    await render(
      { ...props, config: { columns: [{ ...config.columns[0]!, title: '更新名称' }] } },
      ref,
    );
    expect(host.textContent).toContain('更新名称');
    await render({ ...props, config: { columns: [config.columns[0]!, config.columns[0]!] } }, ref);
    expect(onConfigError).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('更新名称');
  });
  it('portal 内容随单元格更新，卸载释放 React effect', async () => {
    const ref = createRef<TableInstance<TestRow>>(),
      cleanup = vi.fn();
    function Content({ text }: { text: string }): ReactElement {
      useEffect(() => cleanup, []);
      return createElement('b', { 'data-portal': true }, text);
    }
    await render(
      {
        config,
        dataSource: [{ id: '1', name: '初始' }],
        options: { rowKey: 'id' },
        renderers: { name: (value) => createElement(Content, { text: String(value) }) },
      },
      ref,
    );
    expect(host.querySelector('[data-portal]')?.textContent).toBe('初始');
    await act(async () => {
      ref.current!.updateFields([{ rowKey: '1', fields: { name: '更新' } }]);
    });
    expect(host.querySelectorAll('[data-portal]')).toHaveLength(1);
    expect(host.querySelector('[data-portal]')?.textContent).toBe('更新');
    await act(async () => root.unmount());
    expect(cleanup).toHaveBeenCalled();
    expect(host.children).toHaveLength(0);
    root = createRoot(host);
  });
  it('内联 config 与 renderers 引用变化保留撤销历史、列宽和汇总偏好，并刷新闭包内容', async () => {
    const ref = createRef<TableInstance<TestRow>>();
    const computeCount = ({ rows }: { rows: readonly TestRow[] }): number => rows.length;
    const makeConfig = (): TableConfig<TestRow> => ({
      columns: [{ field: 'name', title: '名称', editable: true, width: 160 }],
      summary: {
        items: [{ key: 'count', label: '计数', compute: computeCount }],
      },
    });
    await render(
      {
        config: makeConfig(),
        dataSource: [{ id: '1', name: '初始' }],
        options: { rowKey: 'id' },
        renderers: {
          name: (value) => createElement('b', { 'data-tag': 'v1' }, `v1:${String(value)}`),
        },
      },
      ref,
    );
    await act(async () => {
      ref.current!.updateFields([{ rowKey: '1', fields: { name: '修改' } }]);
      ref.current!.setColumnWidth('name', 240);
      host.querySelector<HTMLButtonElement>('button[aria-label="统计设置"]')!.click();
      const checkbox = host.querySelector<HTMLInputElement>(
        '.et-summary-menu input[type="checkbox"]',
      )!;
      checkbox.click();
    });
    expect(host.querySelector('[data-summary-key="$rowCount"]')).toBeNull();
    await render(
      {
        config: makeConfig(),
        dataSource: [{ id: '1', name: '初始' }],
        options: { rowKey: 'id' },
        renderers: {
          name: (value) => createElement('b', { 'data-tag': 'v2' }, `v2:${String(value)}`),
        },
      },
      ref,
    );
    expect(ref.current!.getCommandState('undo').enabled).toBe(true);
    expect(host.querySelector('[data-summary-key="$rowCount"]')).toBeNull();
    expect(host.querySelector('[data-tag="v2"]')?.textContent).toBe('v2:修改');
  });
  it('configVersion 控制含回调新引用的配置更新时机', async () => {
    const ref = createRef<TableInstance<TestRow>>();
    const makeConfig = (title: string): TableConfig<TestRow> => ({
      columns: [
        {
          field: 'name',
          title,
          editable: true,
          formatter: (v) => String(v ?? ''),
        },
      ],
    });
    await render(
      {
        config: makeConfig('初始标题'),
        configVersion: 1,
        dataSource: [{ id: '1', name: '初始' }],
        options: { rowKey: 'id' },
      },
      ref,
    );
    await act(async () => {
      ref.current!.updateFields([{ rowKey: '1', fields: { name: '本地' } }]);
    });
    await render(
      {
        config: makeConfig('未生效标题'),
        configVersion: 1,
        dataSource: [{ id: '1', name: '初始' }],
        options: { rowKey: 'id' },
      },
      ref,
    );
    expect(host.textContent).toContain('初始标题');
    expect(ref.current!.getCommandState('undo').enabled).toBe(true);
    await render(
      {
        config: makeConfig('新版本标题'),
        configVersion: 2,
        dataSource: [{ id: '1', name: '初始' }],
        options: { rowKey: 'id' },
      },
      ref,
    );
    expect(host.textContent).toContain('新版本标题');
    expect(ref.current!.getCommandState('undo').enabled).toBe(false);
  });
  it('替换 renderers 时向未重渲行传入最新整表 rows（不滞留旧快照）', async () => {
    const ref = createRef<TableInstance<TestRow>>();
    const seen = new Map<string, string>();
    await render(
      {
        config,
        dataSource: [
          { id: '1', name: 'A' },
          { id: '2', name: 'B' },
        ],
        options: { rowKey: 'id' },
        renderers: {
          name: (value, row, rows) => {
            seen.set(row.id, `${String(value)}|b=${rows.find((r) => r.id === '2')?.name ?? ''}`);
            return createElement('span', { 'data-row': row.id }, String(value));
          },
        },
      },
      ref,
    );
    await act(async () => {
      ref.current!.updateFields([{ rowKey: '2', fields: { name: 'B2' } }]);
    });
    await render(
      {
        config,
        dataSource: [
          { id: '1', name: 'A' },
          { id: '2', name: 'B' },
        ],
        options: { rowKey: 'id' },
        renderers: {
          name: (value, row, rows) => {
            const b = rows.find((r) => r.id === '2')?.name ?? '';
            seen.set(row.id, `${String(value)}|b=${b}`);
            return createElement('span', { 'data-row': row.id }, `${String(value)}:${b}`);
          },
        },
      },
      ref,
    );
    expect(seen.get('1')).toBe('A|b=B2');
    expect(host.querySelector('[data-row="1"]')?.textContent).toBe('A:B2');
  });
  it('configVersion 未变时修改 rendererKeys 不提前应用待生效 config', async () => {
    const ref = createRef<TableInstance<TestRow>>();
    await render(
      {
        config: { columns: [{ field: 'name', title: '旧标题', editable: true }] },
        configVersion: 1,
        dataSource: [{ id: '1', name: 'A' }],
        options: { rowKey: 'id' },
      },
      ref,
    );
    await render(
      {
        config: { columns: [{ field: 'name', title: '待生效标题', editable: true }] },
        configVersion: 1,
        dataSource: [{ id: '1', name: 'A' }],
        options: { rowKey: 'id' },
        renderers: { name: (v) => createElement('em', null, String(v)) },
      },
      ref,
    );
    expect(host.textContent).toContain('旧标题');
    expect(host.textContent).not.toContain('待生效标题');
    expect(host.querySelector('em')?.textContent).toBe('A');
  });
  it('移除 renderer 同时传入非法 config 时保留原有效 renderer', async () => {
    const ref = createRef<TableInstance<TestRow>>();
    const onConfigError = vi.fn();
    await render(
      {
        config,
        dataSource: [{ id: '1', name: '保留内容' }],
        options: { rowKey: 'id' },
        onConfigError,
        renderers: { name: (v) => createElement('strong', { 'data-keep': true }, String(v)) },
      },
      ref,
    );
    expect(host.querySelector('[data-keep]')?.textContent).toBe('保留内容');
    await render(
      {
        config: { columns: [config.columns[0]!, config.columns[0]!] },
        dataSource: [{ id: '1', name: '保留内容' }],
        options: { rowKey: 'id' },
        onConfigError,
        renderers: {},
      },
      ref,
    );
    expect(onConfigError).toHaveBeenCalledOnce();
    expect(host.querySelector('[data-keep]')?.textContent).toBe('保留内容');
  });
});
