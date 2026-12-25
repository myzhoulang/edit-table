import type { ModelController } from '../model/model';
import type { Scalar, SummaryConfig } from '../types';
import type { Renderer } from './renderer';
import { errorOf, same } from '../utils/immutable';
import { button, el } from './elements';

/** 复用模型的整表结果；显示偏好只保存在当前实例，不参与数据和撤销历史。 */
export function createSummary<TRow extends object>(
  renderer: Renderer<TRow>,
  model: ModelController<TRow>,
  onError?: (error: Error) => void,
): { refresh: () => void; destroy: () => void } {
  const footer = el('div', 'et-summary'),
    values = el('div', 'et-summary-values'),
    abort = new AbortController(),
    number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 });
  footer.setAttribute('role', 'region');
  footer.setAttribute('aria-label', '整表统计');
  const settings = button('统计设置', '统计设置', openSettings);
  settings.setAttribute('aria-haspopup', 'dialog');
  settings.setAttribute('aria-expanded', 'false');
  footer.append(el('strong', 'et-summary-title', '整表统计'), values, settings);
  renderer.root.append(footer);
  let config: SummaryConfig<TRow> | undefined,
    initialized = false,
    rowCount = true,
    selected = new Set<string>(),
    menu: HTMLDivElement | null = null;
  function closeSettings(): void {
    menu?.remove();
    menu = null;
    settings.setAttribute('aria-expanded', 'false');
  }
  function format(value: Scalar): string {
    return value === null || value === undefined
      ? '—'
      : typeof value === 'number'
        ? number.format(value)
        : String(value);
  }
  function renderValues(): void {
    const nodes: HTMLElement[] = [];
    function append(label: string, value: string, key: string): void {
      const item = el('span', 'et-summary-item');
      item.dataset.summaryKey = key;
      item.append(el('span', 'et-summary-label', label), el('strong', '', value));
      nodes.push(item);
    }
    if (rowCount) append('记录数', number.format(model.getState().entries.length), '$rowCount');
    const summary = model.api.getSummary();
    for (const item of config?.items ?? []) {
      if (!selected.has(item.key)) continue;
      let text = format(summary[item.key]);
      try {
        if (item.formatter) text = item.formatter(summary[item.key]);
      } catch (error) {
        const failure = new Error(`统计项“${item.label}”格式化失败：${errorOf(error).message}`);
        if (onError) onError(failure);
        else console.error('EditTable', failure);
      }
      append(item.label, text, item.key);
    }
    if (!nodes.length) nodes.push(el('span', 'et-summary-empty', '未选择统计项'));
    values.replaceChildren(...nodes);
  }
  function openSettings(): void {
    if (menu) {
      closeSettings();
      return;
    }
    menu = el('div', 'et-summary-menu');
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', '统计设置');
    menu.append(el('strong', 'et-summary-menu-title', '展示统计项'));
    function checkbox(
      label: string,
      checked: boolean,
      key: string,
      change: (value: boolean) => void,
    ): void {
      const line = el('label', 'et-menu-checkbox'),
        input = el('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.dataset.summaryOption = key;
      input.addEventListener('change', () => {
        change(input.checked);
        renderValues();
      });
      line.append(input, document.createTextNode(label));
      menu?.append(line);
    }
    checkbox('记录数', rowCount, '$rowCount', (value) => {
      rowCount = value;
    });
    for (const item of config?.items ?? [])
      checkbox(item.label, selected.has(item.key), item.key, (value) => {
        if (value) selected.add(item.key);
        else selected.delete(item.key);
      });
    const done = button('完成统计设置', '完成', () => {
      closeSettings();
      settings.focus({ preventScroll: true });
    });
    menu.append(done);
    renderer.popup.append(menu);
    settings.setAttribute('aria-expanded', 'true');
    const rect = settings.getBoundingClientRect(),
      bounds = menu.getBoundingClientRect();
    renderer.placePopup(
      menu,
      Math.max(4, Math.min(rect.right - bounds.width, window.innerWidth - bounds.width - 4)),
      Math.max(4, rect.top - bounds.height - 6),
    );
    menu.querySelector('input')?.focus({ preventScroll: true });
  }
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (
        menu &&
        event.target instanceof Node &&
        !menu.contains(event.target) &&
        !settings.contains(event.target)
      )
        closeSettings();
    },
    { signal: abort.signal },
  );
  document.addEventListener(
    'scroll',
    (event) => {
      if (menu && !(event.target instanceof Node && menu.contains(event.target))) closeSettings();
    },
    { capture: true, passive: true, signal: abort.signal },
  );
  window.addEventListener('resize', closeSettings, { signal: abort.signal });
  renderer.popup.addEventListener(
    'keydown',
    (event) => {
      if (!menu?.contains(event.target instanceof Node ? event.target : null)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSettings();
        settings.focus({ preventScroll: true });
      }
      event.stopPropagation();
    },
    { signal: abort.signal },
  );
  function sameDisplay(
    a: SummaryConfig<TRow>['display'],
    b: SummaryConfig<TRow>['display'],
  ): boolean {
    if (a === b) return true;
    if (a === false || b === false) return false;
    return (
      a?.rowCount === b?.rowCount && a?.configurable === b?.configurable && same(a?.items, b?.items)
    );
  }
  return {
    refresh() {
      const next = model.getConfig().summary;
      if (!initialized || next !== config) {
        const displayChanged = !initialized || !sameDisplay(config?.display, next?.display);
        const itemsChanged =
          !initialized ||
          !same(
            config?.items.map((item) => item.key),
            next?.items.map((item) => item.key),
          );
        initialized = true;
        config = next;
        if (displayChanged || itemsChanged) {
          const display = config?.display;
          rowCount = display === false ? false : (display?.rowCount ?? true);
          selected = new Set(
            display === false
              ? []
              : (display?.items ?? config?.items.map((item) => item.key) ?? []),
          );
          closeSettings();
        } else if (menu) {
          const activeKey =
            document.activeElement instanceof HTMLInputElement
              ? document.activeElement.dataset.summaryOption
              : undefined;
          closeSettings();
          openSettings();
          if (activeKey)
            Array.from(menu?.querySelectorAll<HTMLInputElement>('input[data-summary-option]') ?? [])
              .find((input) => input.dataset.summaryOption === activeKey)
              ?.focus({ preventScroll: true });
        }
      }
      footer.hidden = config?.display === false;
      settings.hidden = config?.display !== false && config?.display?.configurable === false;
      renderValues();
    },
    destroy() {
      abort.abort();
      closeSettings();
      footer.remove();
    },
  };
}
