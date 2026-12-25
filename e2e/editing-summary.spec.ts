import { expect, test } from '@playwright/test';
import type { Row } from '../packages/core/src/types';

test.use({ timezoneId: 'Asia/Shanghai' });
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-31T04:00:00Z') });
  await page.goto('/');
  await expect(page.locator('.et-body-table tr[data-kind=record]').first()).toBeVisible();
  await page.evaluate(async () => {
    const path = '/packages/core/src/index.ts';
    const core: typeof import('../packages/core/src/index') = await import(path);
    window.table.destroy();
    window.customTable = core.createTable<Row>(document.querySelector<HTMLElement>('#table')!, {
      rowKey: 'id',
      dataSource: [
        { id: '1', name: '短文本', amount: 2, date: '2026-12-30' },
        {
          id: '2',
          name: `${'这是一段需要完整阅读的长文本。'.repeat(12)}\n原有第二行`,
          amount: 5,
          date: '',
        },
      ],
      config: {
        rowNumbers: true,
        rowPinning: true,
        columns: [
          {
            field: 'name',
            title: '名称',
            width: 160,
            editable: true,
            updateValueBefore: (value: unknown): void => {
              if (value === '无效') throw new Error('请填写有效名称');
            },
          },
          { field: 'amount', title: '数量', editor: 'number', valueType: 'number', editable: true },
          { field: 'date', title: '日期', editor: 'date', valueType: 'date', editable: true },
        ],
        derivedRows: [
          {
            id: 'subtotal',
            level: 'table',
            labelColumn: 'name',
            label: '合计',
            cells: { amount: { type: 'aggregate', agg: 'sum' } },
          },
        ],
        summary: {
          display: { items: ['sum'] },
          items: [
            {
              key: 'sum',
              label: '数量合计',
              compute: ({ rows }) => rows.reduce((sum, row) => sum + Number(row.amount), 0),
              formatter: (value) => `${String(value)} 件`,
            },
            {
              key: 'avg',
              label: '平均数量',
              compute: ({ rows }) =>
                rows.length
                  ? rows.reduce((sum, row) => sum + Number(row.amount), 0) / rows.length
                  : null,
            },
          ],
        },
      },
    });
  });
});

for (const [label, expected] of [
  ['今天', '2026-12-31'],
  ['明天', '2027-01-01'],
  ['一周后', '2027-01-07'],
  ['月底', '2026-12-31'],
])
  test(`快捷日期${label}处理跨年并支持撤销`, async ({ page }) => {
    await page.locator('.et-body-table [data-field=date]').first().dblclick();
    await page
      .getByRole('group', { name: '快捷日期' })
      .getByRole('button', { name: label, exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.customTable.getDataSource()[0]!.date))
      .toBe(expected);
    await page.evaluate(() => window.customTable.executeCommand('undo'));
    expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.date)).toBe(
      '2026-12-30',
    );
  });

test('快捷日期可全局配置、按列覆盖、关闭并沿用自定义格式', async ({ page }) => {
  await page.evaluate(() => {
    window.customTable.updateConfig({
      columns: [
        {
          field: 'date',
          title: '日期',
          editor: 'date',
          editable: true,
          editorProps: { format: 'DD/MM/YYYY' },
        },
      ],
      editorOptions: {
        date: {
          shortcuts: [
            {
              label: '三天后',
              getDate: (today: Date): Date =>
                new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3),
            },
          ],
        },
      },
    });
  });
  await page.locator('.et-body-table [data-field=date]').first().dblclick();
  await expect(page.locator('.et-date-shortcuts button')).toHaveCount(1);
  await page.getByRole('button', { name: '三天后', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.customTable.getDataSource()[0]!.date))
    .toBe('03/01/2027');
  await page.evaluate(() => {
    window.customTable.updateConfig({
      columns: [
        {
          field: 'date',
          title: '日期',
          editor: 'date',
          editable: true,
          editorProps: { shortcuts: false },
        },
      ],
      editorOptions: {
        date: { shortcuts: [{ label: '今天', getDate: (today: Date): Date => today }] },
      },
    });
  });
  await page.locator('.et-body-table [data-field=date]').first().dblclick();
  await expect(page.locator('.et-calendar-grid')).toBeVisible();
  await expect(page.locator('.et-date-shortcuts')).toHaveCount(0);
});

test('多行编辑保留换行，Enter 换行、保存、撤销、取消和校验重试', async ({ page }) => {
  const cell = page.locator('.et-body-table [data-field=name]').first();
  await cell.dblclick();
  await page.getByRole('button', { name: '展开多行编辑', exact: true }).click();
  const area = page.locator('textarea.et-editor-input');
  await expect(area).toHaveValue('短文本');
  await area.fill('第一行');
  await area.press('End');
  await area.press('Enter');
  await area.pressSequentially('第二行');
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.name)).toBe('短文本');
  await area.press('Control+Enter');
  await expect
    .poll(() => page.evaluate(() => window.customTable.getDataSource()[0]!.name))
    .toBe('第一行\n第二行');
  await page.evaluate(() => window.customTable.executeCommand('undo'));
  await cell.dblclick();
  await page.getByRole('button', { name: '展开多行编辑', exact: true }).click();
  await area.fill('不保存');
  await page.getByRole('button', { name: '取消编辑', exact: true }).click();
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.name)).toBe('短文本');
  await cell.dblclick();
  await page.getByRole('button', { name: '展开多行编辑', exact: true }).click();
  await area.fill('无效');
  await page.getByRole('button', { name: '保存文本', exact: true }).click();
  await expect(page.locator('.et-editor-error')).toHaveText('请填写有效名称');
  await expect(area).toHaveValue('无效');
  await area.fill('修正后的文本');
  await page.getByRole('button', { name: '保存文本', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.customTable.getDataSource()[0]!.name))
    .toBe('修正后的文本');
});

test('已有长文本和连续输入自动展开，保持完整草稿和光标', async ({ page }) => {
  await page.locator('.et-body-table [data-field=name]').nth(1).dblclick();
  const area = page.locator('textarea.et-editor-input');
  await expect(area).toHaveValue(`${'这是一段需要完整阅读的长文本。'.repeat(12)}\n原有第二行`);
  await area.press('Escape');
  await page.evaluate(() => {
    window.customTable.updateFields([{ rowKey: '2', fields: { name: '已有长文本'.repeat(60) } }]);
  });
  await page.locator('.et-body-table [data-field=name]').nth(1).dblclick();
  await expect(area).toHaveValue('已有长文本'.repeat(60));
  await area.press('Escape');
  await page.locator('.et-body-table [data-field=name]').first().dblclick();
  const input = page.getByRole('textbox', { name: '编辑名称' });
  await input.dispatchEvent('compositionstart');
  // 用组合输入事件模拟尚未确认的草稿；Playwright.fill 在 Firefox 会主动结束组合输入。
  await input.evaluate((element: HTMLInputElement) => {
    element.value = '连续输入的内容'.repeat(30);
    element.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
  });
  await expect(area).toHaveCount(0);
  await input.dispatchEvent('compositionend');
  await expect(area).toBeVisible();
  await expect(area).toHaveValue('连续输入的内容'.repeat(30));
  const bounds = await area.boundingBox();
  expect(bounds!.width).toBeGreaterThan(300);
  expect(bounds!.height).toBeGreaterThan(100);
});

test('在单行模式粘贴多行文本保留换行和替换选区，并遵循长度限制', async ({ page }) => {
  await page.evaluate(() => {
    window.customTable.updateConfig({
      columns: [{ field: 'name', title: '名称', editable: true, editorProps: { maxLength: 9 } }],
    });
  });
  await page.locator('.et-body-table [data-field=name]').first().dblclick();
  await page.getByRole('textbox', { name: '编辑名称' }).evaluate((element: HTMLInputElement) => {
    element.setSelectionRange(1, 2);
    const clipboard = new DataTransfer();
    clipboard.setData('text/plain', '第一行\r\n第二行内容');
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    // Firefox 的合成 ClipboardEvent 不接收构造参数中的 clipboardData。
    Object.defineProperty(event, 'clipboardData', { value: clipboard });
    element.dispatchEvent(event);
  });
  await expect(page.locator('textarea.et-editor-input')).toHaveValue('短第一行\n第二行本');
  await page.getByRole('button', { name: '保存文本', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.customTable.getDataSource()[0]!.name))
    .toBe('短第一行\n第二行本');
});

test('汇总配置保留显示选择，更新和撤销同步，不重复统计派生行与固定行', async ({ page }) => {
  const footer = page.getByRole('region', { name: '整表统计' });
  await expect(footer.locator('[data-summary-key="$rowCount"]')).toHaveText('记录数2');
  await expect(footer.locator('[data-summary-key=sum]')).toHaveText('数量合计7 件');
  await expect(footer.locator('[data-summary-key=avg]')).toHaveCount(0);
  await page.evaluate(() => window.customTable.pinRow(0));
  await expect(footer.locator('[data-summary-key="$rowCount"]')).toHaveText('记录数2');
  await page.getByRole('button', { name: '统计设置', exact: true }).click();
  const menu = page.getByRole('dialog', { name: '统计设置' });
  await menu.getByRole('checkbox', { name: '平均数量' }).check();
  await menu.getByRole('checkbox', { name: '记录数' }).uncheck();
  await menu.getByRole('checkbox', { name: '数量合计' }).uncheck();
  await menu.getByRole('checkbox', { name: '平均数量' }).uncheck();
  await expect(footer).toContainText('未选择统计项');
  await menu.getByRole('checkbox', { name: '平均数量' }).check();
  await menu.getByRole('checkbox', { name: '平均数量' }).press('Escape');
  await expect(page.getByRole('button', { name: '统计设置', exact: true })).toBeFocused();
  await expect(menu).toHaveCount(0);
  await page.evaluate(() => {
    window.customTable.updateFields([{ rowKey: '1', fields: { amount: 10 } }]);
    window.customTable.setTheme('dark');
    window.customTable.setColumnVisibility('amount', false);
  });
  await expect(footer.locator('[data-summary-key=avg]')).toHaveText('平均数量7.5');
  await expect(footer.locator('[data-summary-key=sum]')).toHaveCount(0);
  expect(await page.evaluate(() => window.customTable.getSubmission().summary)).toEqual({
    sum: 15,
    avg: 7.5,
  });
  await page.evaluate(() => window.customTable.executeCommand('undo'));
  await expect(footer.locator('[data-summary-key=avg]')).toHaveText('平均数量3.5');
  await page.evaluate(() => window.customTable.setDataSource([]));
  await expect(footer.locator('[data-summary-key=avg]')).toHaveText('平均数量—');
  await page.getByRole('button', { name: '统计设置', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '统计设置' })).toBeVisible();
});

test('显式 textarea 编辑器与汇总栏关闭配置生效，销毁清理外部浮层', async ({ page }) => {
  await page.evaluate(() => {
    window.customTable.destroy();
  });
  await page.evaluate(async () => {
    const path = '/packages/core/src/index.ts';
    const core: typeof import('../packages/core/src/index') = await import(path);
    window.customTable = core.createTable<Row>(document.querySelector<HTMLElement>('#table')!, {
      rowKey: 'id',
      dataSource: [{ id: '1', name: '固定多行' }],
      getPopupContainer: () => document.body,
      config: {
        columns: [{ field: 'name', title: '名称', editor: 'textarea', editable: true }],
        summary: { items: [], display: false },
      },
    });
  });
  await expect(page.getByRole('region', { name: '整表统计' })).toHaveCount(0);
  await page.locator('.et-body-table [data-field=name]').dblclick();
  await expect(page.locator('textarea.et-editor-input')).toHaveValue('固定多行');
  await page.evaluate(() => window.customTable.destroy());
  await expect(page.locator('.et-popup-layer')).toHaveCount(0);
});
