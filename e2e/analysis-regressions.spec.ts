import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { CreateTableOptions, Row } from '../packages/core/src/types';

async function mount(page: Page, options: CreateTableOptions<Row>): Promise<void> {
  try {
    await page.goto('/');
    await page.evaluate(async (serialized: string) => {
      const options: CreateTableOptions<Row> = JSON.parse(serialized);
      const path = '/packages/core/src/index.ts';
      const core: typeof import('../packages/core/src/index') = await import(path);
      window.table.destroy();
      document.body.innerHTML =
        '<div id="regression-host" style="width:700px;margin:80px 30px"></div><button id="outside">外部按钮</button>';
      window.customTable = core.createTable<Row>(
        document.getElementById('regression-host')!,
        options,
      );
    }, JSON.stringify(options));
    await expect(page.locator('.et-body-table')).toBeVisible();
  } catch (error) {
    throw new Error('回归案例初始化失败', { cause: error });
  }
}

test('选择编辑器的空白草稿可以取消，也可以提交清空', async ({ page }) => {
  await mount(page, {
    height: 180,
    rowKey: 'id',
    dataSource: [{ id: 'a', single: 'A', multi: ['A'], path: ['A'] }],
    config: {
      columns: [
        { field: 'single', title: '单选', editable: true, editor: 'select', options: ['A', 'B'] },
        {
          field: 'multi',
          title: '多选',
          editable: true,
          editor: 'select',
          options: ['A', 'B'],
          editorProps: { multiple: true },
        },
        { field: 'path', title: '级联', editable: true, editor: 'cascader', options: ['A', 'B'] },
      ],
    },
  });
  for (const field of ['single', 'multi', 'path']) {
    const cell = page.locator(`.et-body-table [data-field=${field}]`);
    await cell.click();
    await page.keyboard.press('Backspace');
    const editor = page.locator('.et-editor-input');
    await expect(editor).toHaveValue('');
    await editor.press('Escape');
    await expect(cell).toHaveText('A');
    await page.keyboard.press('Backspace');
    await editor.press('Enter');
    await expect(cell).toHaveText('');
  }
  expect(await page.evaluate(() => window.customTable.getDataSource()[0])).toMatchObject({
    single: '',
    multi: [],
    path: [],
  });
});

test('弹层内部可以滚动，页面滚动会关闭统计设置', async ({ page }) => {
  await mount(page, {
    height: 180,
    dataSource: [{ v0: '内容' }],
    config: {
      columns: Array.from({ length: 50 }, (_, i) => ({ field: `v${i}`, title: `列 ${i}` })),
    },
  });
  await page.getByRole('button', { name: '设置显示列' }).click();
  const menu = page.locator('.et-toolbar-menu');
  expect(
    await menu.evaluate((node) => {
      node.scrollTop = 80;
      node.dispatchEvent(new Event('scroll'));
      return node.scrollTop;
    }),
  ).toBeGreaterThan(0);
  await expect(menu).toBeVisible();
  const settings = page.getByRole('button', { name: '统计设置', exact: true });
  await settings.click();
  await expect(page.getByRole('dialog', { name: '统计设置' })).toBeVisible();
  await page.evaluate(() => {
    document.body.style.height = '2000px';
    window.scrollTo(0, 100);
  });
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('dialog', { name: '统计设置' })).toHaveCount(0);
});

test('合并格显示非首行的校验错误及悬停提示', async ({ page }) => {
  await mount(page, {
    height: 180,
    rowKey: 'id',
    dataSource: [
      { id: 'a', g: '同组' },
      { id: 'b', g: '同组' },
    ],
    config: { columns: [{ field: 'g', title: '组' }] },
  });
  const result = await page.evaluate(async () => {
    window.customTable.updateConfig({
      columns: [
        {
          field: 'g',
          title: '组',
          rules: (_value, row) =>
            row.id === 'b' ? [{ validator: () => new Error('组内第二行有误') }] : [],
        },
      ],
      groups: [{ key: 'g', fields: ['g'] }],
      merges: { vertical: [{ column: 'g', by: 'g' }] },
    });
    return await window.customTable.validate();
  });
  expect(result.firstError?.target).toMatchObject({ rowKey: 'b' });
  await expect(page.locator('.et-merged-cell')).toHaveAttribute('aria-invalid', 'true');
  await page
    .locator('.et-body-table tr[data-kind=record]')
    .last()
    .locator('[data-field=g]')
    .hover();
  await expect(page.getByRole('tooltip')).toHaveText('组内第二行有误');
});

test('固定对比行保持正文的跨列布局', async ({ page }) => {
  await mount(page, {
    rowKey: 'id',
    height: 180,
    dataSource: [{ id: 'a', special: true }],
    config: {
      rowPinning: true,
      columns: ['a', 'b', 'c'].map((field) => ({ field, title: field })),
      rowRules: [
        {
          id: 'note',
          match: { field: 'special', equals: true },
          layout: { cells: [{ range: { from: 'a' }, content: { parts: ['跨列说明'] } }] },
        },
      ],
    },
  });
  expect(await page.evaluate(() => window.customTable.pinRow(0))).toBe(true);
  const cells = page.locator('.et-pinned td');
  await expect(cells).toHaveCount(1);
  await expect(cells.first()).toHaveAttribute('colspan', '3');
  await expect(cells.first()).toHaveText('跨列说明');
});

test('放大容器中的数字编辑器保持单元格的屏幕高度', async ({ page }) => {
  await mount(page, {
    height: 180,
    dataSource: [{ v: 1 }],
    config: { columns: [{ field: 'v', title: '数字', editable: true, editor: 'number' }] },
  });
  await page.locator('#regression-host').evaluate((host) => {
    host.style.width = '400px';
    host.style.transform = 'scale(2)';
    host.style.transformOrigin = 'top left';
  });
  const cell = page.locator('.et-body-table [data-field=v]');
  await cell.dblclick();
  const cellBounds = await cell.boundingBox();
  const editorBounds = await page.locator('.et-editor').boundingBox();
  if (!cellBounds || !editorBounds) throw new Error('数字编辑器或单元格不可见');
  expect(Math.abs(editorBounds.height - cellBounds.height)).toBeLessThanOrEqual(2);
});

test('触摸横滑滚动宽表，轻触选择和纵向滑动继续生效', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', '使用 Chromium 的 CDP 输入触控手势');
  await mount(page, {
    height: 180,
    dataSource: Array.from({ length: 30 }, (_, v) => ({ v })),
    config: {
      columns: [
        { field: 'v', title: '数字', width: 160 },
        { field: 'wide', title: '宽列', width: 1200 },
      ],
    },
  });
  const body = page.locator('.et-body-viewport');
  const bounds = await body.boundingBox();
  if (!bounds) throw new Error('表格视口不可见');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const x = Math.round(bounds.x + 420);
  const y = Math.round(bounds.y + 60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (const dx of [30, 80, 180])
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x - dx, y }],
    });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(
    await page.locator('.et-horizontal-scroll').evaluate((el) => el.scrollLeft),
  ).toBeGreaterThan(100);
  expect(await page.evaluate(() => window.customTable.getSelection().active)).toBeNull();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect
    .poll(() => page.evaluate(() => window.customTable.getSelection().active))
    .not.toBeNull();
  const selected = await page.evaluate(() => window.customTable.getSelection().active);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y: y + 70 }],
  });
  for (const dy of [20, 55, 100])
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y + 70 - dy }],
    });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.customTable.getSelection().active)).toEqual(selected);
  await cdp.detach();
});

test('校验失败后外部点击保留活动格，修正后从原格导航', async ({ page }) => {
  await mount(page, {
    rowKey: 'id',
    height: 240,
    dataSource: Array.from({ length: 6 }, (_, i) => ({ id: String(i), a: '文本', v: i })),
    config: {
      columns: [
        { field: 'a', title: '甲', editable: true },
        { field: 'v', title: '数字', editor: 'number', valueType: 'number', editable: true },
      ],
    },
  });
  await page.evaluate(() => {
    window.customTable.setSelection([{ anchor: { row: 3, col: 1 }, focus: { row: 3, col: 1 } }]);
    window.customTable.focus();
  });
  await page.keyboard.press('F2');
  const input = page.locator('.et-editor-input');
  await input.fill('abc');
  await page.locator('#outside').click();
  await expect(page.locator('.et-editor-error')).toBeVisible();
  expect(await page.evaluate(() => window.customTable.getSelection().active)).toEqual({
    row: 3,
    col: 1,
  });
  await input.fill('9');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  expect(await page.evaluate(() => window.customTable.getSelection().active)).toEqual({
    row: 4,
    col: 1,
  });
});

test('合并分类的冲突粘贴拒绝整个事务，同值填充仍可整组重命名', async ({ page }) => {
  await mount(page, {
    rowKey: 'id',
    height: 180,
    dataSource: ['a', 'b', 'c'].map((id) => ({ id, g: '原分类' })),
    config: {
      columns: [{ field: 'g', title: '分类', editable: true }],
      groups: [{ key: 'g', fields: ['g'], renameFields: ['g'] }],
      merges: { vertical: [{ column: 'g', by: 'g' }] },
    },
  });
  await page.evaluate(() =>
    window.customTable.setSelection([{ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }]),
  );
  expect(
    (await page.evaluate(() => window.customTable.executeCommand('paste', '分类A\n分类B\n分类C')))
      .code,
  ).toBe('conflicting-values');
  expect(await page.evaluate(() => window.customTable.getDataSource().map((row) => row.g))).toEqual(
    ['原分类', '原分类', '原分类'],
  );
  expect((await page.evaluate(() => window.customTable.executeCommand('paste', '新分类'))).ok).toBe(
    true,
  );
  expect(await page.evaluate(() => window.customTable.getDataSource().map((row) => row.g))).toEqual(
    ['新分类', '新分类', '新分类'],
  );
});

test('带平移和缩放的祖先内编辑框对齐，外层滚动后跟随单元格', async ({ page }) => {
  await mount(page, {
    rowKey: 'id',
    height: 180,
    dataSource: [{ id: 'a', v: '内容' }],
    config: { columns: [{ field: 'v', title: '值', editable: true }] },
  });
  await page.evaluate(() => {
    const host = document.getElementById('regression-host')!;
    host.style.transform = 'translateX(80px) scale(0.9)';
    host.style.transformOrigin = 'top left';
    host.style.marginTop = '400px';
    document.body.style.height = '2200px';
    window.customTable.setSelection([{ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }]);
    window.customTable.focus();
  });
  await page.keyboard.press('F2');
  const aligned = async (): Promise<number> => {
    try {
      return await page.evaluate(() => {
        const editor = document.querySelector('.et-editor')!.getBoundingClientRect(),
          cell = document.querySelector('td[data-field="v"]')!.getBoundingClientRect();
        return Math.max(
          Math.abs(editor.left - cell.left),
          Math.abs(editor.top - cell.top),
          Math.abs(editor.width - cell.width),
        );
      });
    } catch (error) {
      throw new Error('读取编辑框位置失败', { cause: error });
    }
  };
  await expect.poll(aligned).toBeLessThan(3);
  await page.evaluate(() => window.scrollTo(0, 100));
  await expect.poll(aligned).toBeLessThan(3);
});

test('合并格部分可见或完全横向移出时保留草稿，取消后不写入', async ({ page }) => {
  await mount(page, {
    rowKey: 'id',
    height: 180,
    dataSource: Array.from({ length: 40 }, (_, i) => ({
      id: String(i),
      g: i < 10 ? 'A' : 'B',
      v: i,
    })),
    config: {
      columns: [
        { field: 'g', title: '组', editable: true, width: 200 },
        { field: 'v', title: '值', width: 1200 },
      ],
      groups: [{ key: 'g', fields: ['g'], renameFields: ['g'] }],
      merges: { vertical: [{ column: 'g', by: 'g' }] },
    },
  });
  await page.evaluate(() => {
    window.customTable.setSelection([{ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }]);
    window.customTable.focus();
  });
  await page.keyboard.press('F2');
  const input = page.getByRole('textbox', { name: '编辑组' });
  await input.fill('分组草稿');
  await page.locator('.et-body-viewport').evaluate((body) => {
    body.scrollTop = 55;
    body.dispatchEvent(new Event('scroll'));
  });
  await expect(page.locator('.et-editor')).toBeVisible();
  await page.locator('.et-horizontal-scroll').evaluate((scroll) => {
    scroll.scrollLeft = 600;
    scroll.dispatchEvent(new Event('scroll'));
  });
  await expect(input).toBeVisible();
  await expect(input).toHaveValue('分组草稿');
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.g)).toBe('A');
  await input.press('Escape');
  await expect(page.locator('.et-editor')).toHaveCount(0);
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.g)).toBe('A');
});

test('无行号时逐行固定按钮留在管理区，不随横向滚动消失', async ({ page }) => {
  await mount(page, {
    rowKey: 'id',
    height: 180,
    dataSource: [{ id: 'a', v: '内容', x: '其他' }],
    config: {
      rowNumbers: false,
      rowPinning: true,
      columns: [
        { field: 'v', title: '值', width: 200 },
        { field: 'x', title: '其他', width: 1200 },
      ],
    },
  });
  await page.evaluate(() => window.customTable.pinRow(0));
  await page.locator('.et-horizontal-scroll').evaluate((scroll) => {
    scroll.scrollLeft = 600;
    scroll.dispatchEvent(new Event('scroll'));
  });
  await expect(page.getByRole('button', { name: '定位到第 1 行', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: '取消固定第 1 行', exact: true }).click();
  expect(await page.evaluate(() => window.customTable.getPinnedRows())).toEqual([]);
});

test('多选数组经原生复制和粘贴保持结构', async ({ page }) => {
  await mount(page, {
    rowKey: 'id',
    height: 180,
    dataSource: [
      { id: 'a', v: ['a,b', 'c'] },
      { id: 'b', v: [] },
    ],
    config: {
      columns: [
        {
          field: 'v',
          title: '多选',
          editable: true,
          editor: 'select',
          editorProps: { multiple: true },
        },
      ],
    },
  });
  const copied = await page.evaluate(() => {
    window.customTable.setSelection([{ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }]);
    const data = new DataTransfer(),
      event = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: data });
    document.querySelector('.edit-table')!.dispatchEvent(event);
    window.customTable.setSelection([{ anchor: { row: 1, col: 0 }, focus: { row: 1, col: 0 } }]);
    return { text: data.getData('text/plain'), html: data.getData('text/html') };
  });
  expect(
    (await page.evaluate((copied) => window.customTable.executeCommand('paste', copied), copied))
      .ok,
  ).toBe(true);
  expect(await page.evaluate(() => window.customTable.getDataSource()[1]!.v)).toEqual(['a,b', 'c']);
});
