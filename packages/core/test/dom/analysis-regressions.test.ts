// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createController } from '../../src/model/model';
import { createRenderer } from '../../src/dom/renderer';
import { createEditors } from '../../src/dom/editors';
import { createTable } from '../../src/dom/table';
import type { CreateTableOptions, Row, TableConfig } from '../../src/types';

let cleanup: (() => void)[] = [];
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(180);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(700);
});
afterEach(() => {
  for (const dispose of cleanup.reverse()) dispose();
  cleanup = [];
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup(
  config: TableConfig<Row>,
  dataSource: Row[],
): {
  model: ReturnType<typeof createController<Row>>;
  renderer: ReturnType<typeof createRenderer<Row>>;
} {
  const options: CreateTableOptions<Row> = { config, dataSource, rowKey: 'id', height: 180 };
  const model = createController(options),
    renderer = createRenderer(host, options, model);
  cleanup.push(() => {
    renderer.destroy();
    model.api.destroy();
  });
  return { model, renderer };
}
const base = (): TableConfig<Row> => ({
  columns: [
    { field: 'g', title: '组', editable: true },
    { field: 'v', title: '值', editable: true },
  ],
});

describe('分析报告的 DOM 回归', () => {
  it('自动行高变化只查询当前窗口内合并块', () => {
    const config = base();
    config.rowHeight = 'auto';
    config.virtualization = { threshold: 10, overscan: 2 };
    config.groups = [{ key: 'g', fields: ['g'] }];
    config.merges = { vertical: [{ column: 'g', by: 'g' }] };
    const { renderer } = setup(
      config,
      Array.from({ length: 2000 }, (_, i) => ({ id: String(i), g: Math.floor(i / 2), v: i })),
    );
    const query = vi.spyOn(renderer.view(), 'intersecting');
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ): DOMRect {
      return new DOMRect(
        0,
        0,
        700,
        this.matches('tr[data-kind="record"]') && Number(this.dataset.viewIndex) > 1000 ? 70 : 38,
      );
    });
    renderer.body.scrollTop = renderer.view().metrics.rowTop(1800);
    renderer.body.dispatchEvent(new Event('scroll'));
    expect(query.mock.calls.every(([start]) => start > 1700)).toBe(true);
    expect(host.querySelectorAll('.et-merged-cell').length).toBeLessThan(20);
  });

  it('合并格支持自定义渲染、批注和校验中样式，移除与销毁时清理', async () => {
    const config = base();
    let renders = 0,
      disposed = 0;
    config.columns[0]!.render = (_value, _row, _rows, container): (() => void) => {
      renders++;
      container.textContent = '自定义内容';
      return () => {
        disposed++;
      };
    };
    config.columns[0]!.comment = () => '批注';
    const releases: (() => void)[] = [];
    config.columns[0]!.rules = [
      {
        asyncValidator: (): Promise<void> =>
          new Promise<void>((resolve) => {
            releases.push(resolve);
          }),
      },
    ];
    config.groups = [{ key: 'g', fields: ['g'] }];
    config.merges = { vertical: [{ column: 'g', by: 'g' }] };
    const { model, renderer } = setup(config, [
      { id: '1', g: 'A' },
      { id: '2', g: 'A' },
    ]);
    expect(host.querySelector('.et-merged-content')?.textContent).toBe('自定义内容');
    expect(host.querySelector('.et-merged-cell.et-comment')).not.toBeNull();
    const pending = model.write(
      [{ target: { kind: 'record', rowKey: '1', field: 'v' }, value: 2 }],
      'edit',
    );
    await pending;
    // 全表校验保持等待状态，覆盖层必须同步可访问属性和视觉标记。
    const validation = model.api.validate();
    renderer.refresh(false);
    expect(host.querySelector('.et-merged-cell')?.getAttribute('aria-busy')).toBe('true');
    expect(host.querySelector('.et-merged-cell.et-validating')).not.toBeNull();
    expect(renderer.content({ row: 1, col: 0 })?.textContent).toBe('自定义内容');
    renderer.destroy();
    expect(disposed).toBe(renders);
    model.api.destroy();
    for (const release of releases) release();
    await validation;
  });

  it('复用到合并占位格时移除旧错误、批注与 ARIA 属性', async () => {
    const config = base();
    config.virtualization = { threshold: 10, overscan: 1 };
    config.columns[0]!.comment = (row) => (row.id === '0' ? '旧批注' : undefined);
    config.columns[0]!.rules = [
      { validator: (_rule, value) => (value === 'bad' ? new Error('旧错误') : true) },
    ];
    config.groups = [{ key: 'g', fields: ['g'] }];
    config.merges = { vertical: [{ column: 'g', by: 'g' }] };
    const { model, renderer } = setup(
      config,
      Array.from({ length: 200 }, (_, i) => ({ id: String(i), g: i ? 'big' : 'bad', v: i })),
    );
    await model.api.validate();
    renderer.refresh();
    renderer.body.scrollTop = renderer.view().metrics.rowTop(120);
    renderer.body.dispatchEvent(new Event('scroll'));
    expect(
      host.querySelector(
        '.et-merge-placeholder.et-invalid, .et-merge-placeholder.et-comment, .et-merge-placeholder[title], .et-merge-placeholder[data-tooltip], .et-merge-placeholder[aria-invalid]',
      ),
    ).toBeNull();
  });

  it('滚动时不扫描全表错误数组，也不构造锁定行数组', async () => {
    const config = base();
    config.virtualization = { threshold: 10, overscan: 1 };
    config.columns[1]!.rules = [{ validator: () => new Error('必填') }];
    const { model, renderer } = setup(
      config,
      Array.from({ length: 1000 }, (_, i) => ({ id: String(i), v: '' })),
    );
    await model.api.validate();
    renderer.refresh();
    const errors = [...model.getErrors()];
    vi.spyOn(model, 'getErrors').mockReturnValue(errors);
    renderer.refresh();
    const map = vi.spyOn(errors, 'map');
    const find = vi.spyOn(errors, 'find');
    const locked = vi.spyOn(model.api, 'getLockedRows');
    renderer.body.scrollTop = renderer.view().metrics.rowTop(500);
    renderer.body.dispatchEvent(new Event('scroll'));
    expect(map).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
    expect(locked).not.toHaveBeenCalled();
  });

  it('重复打开同格保持输入节点与光标，数字步进精确且受上下限约束', () => {
    const config = base();
    config.columns[1] = {
      field: 'v',
      title: '值',
      editable: true,
      editor: 'number',
      valueType: 'number',
      editorProps: { step: 0.1, min: 0, max: 0.3 },
    };
    const { model, renderer } = setup(config, [{ id: '1', v: 0.2 }]);
    const table = createTable(document.createElement('div'), {
      config,
      dataSource: [{ id: '1', v: 0.2 }],
      rowKey: 'id',
    });
    cleanup.push(() => table.destroy());
    const editors = createEditors(renderer, model, () => table);
    cleanup.push(() => editors.destroy());
    const cell = { row: 0, col: 1 };
    editors.start(cell);
    const input = host.querySelector<HTMLInputElement>('.et-editor-input')!;
    input.setSelectionRange(1, 1);
    editors.start({ ...cell });
    editors.start(cell);
    expect(host.querySelector('.et-editor-input')).toBe(input);
    expect(input.selectionStart).toBe(1);
    host.querySelector<HTMLButtonElement>('button[aria-label="增加"]')!.click();
    expect(input.value).toBe('0.3');
    host.querySelector<HTMLButtonElement>('button[aria-label="增加"]')!.click();
    expect(input.value).toBe('0.3');
    input.value = 'abc';
    host.querySelector<HTMLButtonElement>('button[aria-label="增加"]')!.click();
    expect(input.value).toBe('abc');
    expect(host.querySelector('.et-editor-error')?.textContent).toContain('请输入有效数字');
  });

  it('编辑态点击滚动条后 pointerup 恢复输入焦点，Escape 可取消而不写入', () => {
    const config = base();
    const { model, renderer } = setup(config, [{ id: '1', g: 'A', v: '原值' }]);
    const table = createTable(document.createElement('div'), {
      config,
      dataSource: [{ id: '1', g: 'A', v: '原值' }],
      rowKey: 'id',
    });
    cleanup.push(() => table.destroy());
    const editors = createEditors(renderer, model, () => table);
    cleanup.push(() => editors.destroy());
    editors.start({ row: 0, col: 1 });
    const input = host.querySelector<HTMLInputElement>('.et-editor-input')!;
    input.value = '未保存';
    const horizontal = host.querySelector<HTMLElement>('.et-horizontal-scroll')!;
    horizontal.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    input.blur();
    document.dispatchEvent(new Event('pointerup', { bubbles: true }));
    expect(document.activeElement).toBe(input);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    expect(editors.active()).toBe(false);
    expect(model.api.getDataSource()[0]!.v).toBe('原值');
  });

  it('date 输入框保留左右/Home/End 光标移动，PageDown 切换至日历导航', () => {
    const config: TableConfig<Row> = {
      columns: [{ field: 'd', title: '日期', editable: true, editor: 'date' }],
    };
    const { model, renderer } = setup(config, [{ id: '1', d: '2026-01-31' }]);
    const table = createTable(document.createElement('div'), {
      config,
      dataSource: [{ id: '1', d: '2026-01-31' }],
      rowKey: 'id',
    });
    cleanup.push(() => table.destroy());
    const editors = createEditors(renderer, model, () => table);
    cleanup.push(() => editors.destroy());
    editors.start({ row: 0, col: 0 });
    const input = host.querySelector<HTMLInputElement>('.et-editor-input')!;
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(input);
    }
    const pageDown = new KeyboardEvent('keydown', {
      key: 'PageDown',
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(pageDown);
    expect(pageDown.defaultPrevented).toBe(true);
    const activeDay = host.querySelector<HTMLButtonElement>('.et-calendar-day[tabindex="0"]')!;
    expect(document.activeElement).toBe(activeDay);
    expect(activeDay.getAttribute('aria-label')).toBe('2026-02-28');
    const navRight = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    });
    activeDay.dispatchEvent(navRight);
    expect(navRight.defaultPrevented).toBe(true);
    expect(host.querySelector('.et-calendar-day[tabindex="0"]')?.getAttribute('aria-label')).toBe(
      '2026-03-01',
    );
  });

  it('CSS scale 缩放下编辑器尺寸与下拉 maxHeight 在本地坐标空间内保持比例', () => {
    const config: TableConfig<Row> = {
      columns: [
        {
          field: 's',
          title: '选择',
          editable: true,
          editor: 'select',
          options: [{ label: '一', value: '1' }],
        },
      ],
    };
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    cleanup.push(() => {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
    });
    for (const scale of [0.5, 2]) {
      const { model, renderer } = setup(config, [{ id: '1', s: '1' }]);
      const table = createTable(document.createElement('div'), {
        config,
        dataSource: [{ id: '1', s: '1' }],
        rowKey: 'id',
      });
      cleanup.push(() => table.destroy());
      const origOffsetW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
      const origOffsetH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40);
      const rectSpy = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: HTMLElement): DOMRect {
          if (this.getAttribute('aria-hidden') === 'true' && this.style.position === 'fixed') {
            return new DOMRect(0, 0, 100 * scale, 100 * scale);
          }
          if (this === renderer.body) {
            return new DOMRect(0, 100 * scale, 100 * scale, 40 * scale);
          }
          return new DOMRect(0, 100 * scale, 60 * scale, 40 * scale);
        });
      const editors = createEditors(renderer, model, () => table);
      cleanup.push(() => editors.destroy());
      editors.start({ row: 0, col: 0 });
      const box = renderer.popup.querySelector<HTMLElement>('.et-editor')!;
      const dropdown = renderer.popup.querySelector<HTMLElement>('.et-editor-dropdown')!;
      expect(Number.parseFloat(box.style.height)).toBeCloseTo(39, 1);
      expect(Number.parseFloat(dropdown.style.maxHeight)).toBeLessThanOrEqual(330);
      expect(Number.parseFloat(dropdown.style.maxHeight)).toBeGreaterThanOrEqual(150);
      rectSpy.mockRestore();
      if (origOffsetW) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetW);
      if (origOffsetH) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetH);
      editors.destroy();
    }
  });

  it('外部 popup 容器内滚动不触发编辑器位置刷新', () => {
    const popupHost = document.createElement('div');
    document.body.append(popupHost);
    cleanup.push(() => popupHost.remove());
    const config: TableConfig<Row> = {
      columns: [
        {
          field: 's',
          title: '选择',
          editable: true,
          editor: 'select',
          options: [{ label: '一', value: '1' }],
        },
      ],
    };
    const table = createTable(host, {
      config,
      dataSource: [{ id: '1', s: '1' }],
      rowKey: 'id',
      getPopupContainer: () => popupHost,
    });
    cleanup.push(() => table.destroy());
    table.setSelection([{ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }]);
    table.focus();
    host
      .querySelector('.edit-table')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    const dropdown = popupHost.querySelector<HTMLElement>('.et-editor-dropdown')!;
    expect(dropdown).not.toBeNull();
    const box = popupHost.querySelector<HTMLElement>('.et-editor')!;
    const setProp = vi.spyOn(box.style, 'left', 'set');
    dropdown.dispatchEvent(new Event('scroll', { bubbles: false }));
    expect(setProp).not.toHaveBeenCalled();
  });

  it('触屏 pointerdown 不阻止默认行为，横滑锁定调用 setPointerCapture，外部 pointerup 释放状态', () => {
    const table = createTable(host, {
      config: {
        columns: [
          { field: 'a', title: 'A', width: 200 },
          { field: 'b', title: 'B', width: 1200 },
        ],
      },
      dataSource: [{ id: '1', a: '1', b: '2' }],
      rowKey: 'id',
    });
    cleanup.push(() => table.destroy());
    const body = host.querySelector<HTMLElement>('.et-body-viewport')!;
    const horizontal = host.querySelector<HTMLElement>('.et-horizontal-scroll')!;
    vi.spyOn(body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 700, 180));
    const capture = vi.fn();
    const release = vi.fn();
    const hasCapture = vi.fn().mockReturnValue(true);
    Object.defineProperty(body, 'setPointerCapture', { configurable: true, value: capture });
    Object.defineProperty(body, 'releasePointerCapture', { configurable: true, value: release });
    Object.defineProperty(body, 'hasPointerCapture', { configurable: true, value: hasCapture });

    function makePointer(type: string, x: number, y: number): Event {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(ev, {
        pointerType: 'touch',
        pointerId: 7,
        isPrimary: true,
        button: 0,
        clientX: x,
        clientY: y,
      });
      return ev;
    }

    const down = makePointer('pointerdown', 200, 15);
    body.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);

    body.dispatchEvent(makePointer('pointermove', 160, 15));
    expect(capture).toHaveBeenCalledWith(7);
    expect(horizontal.scrollLeft).toBeGreaterThanOrEqual(0);

    document.dispatchEvent(makePointer('pointerup', 100, 300));
    expect(release).toHaveBeenCalledWith(7);
  });

  it('scale(2) 且下方空间不足时下拉面板向上展开（按剩余空间直接比较）', () => {
    const config: TableConfig<Row> = {
      columns: [
        {
          field: 's',
          title: '选择',
          editable: true,
          editor: 'select',
          options: [{ label: '一', value: '1' }],
        },
      ],
    };
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    cleanup.push(() => {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
    });
    const { model, renderer } = setup(config, [{ id: '1', s: '1' }]);
    const table = createTable(document.createElement('div'), {
      config,
      dataSource: [{ id: '1', s: '1' }],
      rowKey: 'id',
    });
    cleanup.push(() => table.destroy());
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement): DOMRect {
        if (this.getAttribute('aria-hidden') === 'true' && this.style.position === 'fixed') {
          return new DOMRect(0, 0, 200, 200);
        }
        if (this === renderer.body) {
          return new DOMRect(0, 0, 400, 600);
        }
        return new DOMRect(0, 380, 160, 78);
      });
    vi.spyOn(renderer, 'rect').mockReturnValue({ left: 0, top: 380, width: 160, height: 78 });
    const editors = createEditors(renderer, model, () => table);
    cleanup.push(() => editors.destroy());
    editors.start({ row: 0, col: 0 });
    const dropdown = renderer.popup.querySelector<HTMLElement>('.et-editor-dropdown')!;
    expect(dropdown.classList.contains('et-dropdown-above')).toBe(true);
    rectSpy.mockRestore();
  });

  it('汇总 display 属性顺序变化保留勾选偏好，仅更新 label 时同步已打开菜单', () => {
    const table = createTable(host, {
      rowKey: 'id',
      dataSource: [{ id: '1', v: 2 }],
      config: {
        columns: [{ field: 'v', title: '值' }],
        summary: {
          display: { rowCount: true, items: ['sum'] },
          items: [{ key: 'sum', label: '旧标签', compute: ({ rows }) => rows.length }],
        },
      },
    });
    cleanup.push(() => table.destroy());
    host.querySelector<HTMLButtonElement>('button[aria-label="统计设置"]')!.click();
    const rowCountBox = host.querySelector<HTMLInputElement>(
      '.et-summary-menu input[data-summary-option="$rowCount"]',
    )!;
    rowCountBox.click();
    expect(host.querySelector('[data-summary-key="$rowCount"]')).toBeNull();
    table.updateConfig({
      columns: [{ field: 'v', title: '值' }],
      summary: {
        display: { items: ['sum'], rowCount: true },
        items: [{ key: 'sum', label: '新标签', compute: ({ rows }) => rows.length }],
      },
    });
    expect(host.querySelector('[data-summary-key="$rowCount"]')).toBeNull();
    expect(host.querySelector('.et-summary-menu')?.textContent).toContain('新标签');
  });
});
