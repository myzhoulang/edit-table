import { expect, test } from '@playwright/test';
import type { Row } from '../packages/core/src/types';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.et-body-table tr[data-kind=record]').first()).toBeVisible();
  await page.evaluate(async () => {
    const path = '/packages/core/src/index.ts';
    const core: typeof import('../packages/core/src/index') = await import(path);
    window.table.destroy();
    document.body.innerHTML = '<div id="cell-host" style="width:640px;margin:80px 40px"></div>';
    window.customTable = core.createTable<Row>(document.querySelector<HTMLElement>('#cell-host')!, {
      rowKey: 'id',
      height: 300,
      dataSource: Array.from({ length: 100 }, (_, index) => ({
        id: `r${index}`,
        project: index < 4 ? '设备A' : '设备B',
        name: `记录 ${index}`,
      })),
      config: {
        rowNumbers: true,
        columns: [
          { field: 'project', title: '项目', width: 122, editable: true },
          { field: 'name', title: '名称', width: 190, editable: true },
          { field: 'tail', title: '其他', width: 900 },
        ],
        groups: [{ key: 'project', fields: ['project'], renameFields: ['project'] }],
        merges: { vertical: [{ column: 'project', by: 'project' }] },
      },
    });
  });
});

for (const density of ['normal', 'compact'] as const)
  test(`${density} 密度下合并文本编辑框覆盖整个合并区，保持居中和分组写入`, async ({ page }) => {
    await page.evaluate((value) => window.customTable.setDensity(value), density);
    await page.locator('.et-body-table tr[data-view-index="0"] [data-field=project]').dblclick();
    const input = page.getByRole('textbox', { name: '编辑项目' });
    await expect(input).toHaveValue('设备A');
    await expect(input).toHaveCSS('text-align', 'center');
    await expect(page.locator('.et-editor')).toHaveCSS('border-radius', '0px');
    const alignment = await page.evaluate(() => {
      const editor = document.querySelector('.et-editor')!.getBoundingClientRect(),
        active = document.querySelector('.et-active-cell')!.getBoundingClientRect();
      return {
        height: editor.height,
        drift: Math.max(
          Math.abs(editor.left - active.left),
          Math.abs(editor.top - active.top),
          Math.abs(editor.width - active.width),
          Math.abs(editor.height - active.height),
        ),
      };
    });
    expect(alignment.height).toBeGreaterThan(100);
    expect(alignment.drift).toBeLessThan(0.01);
    await input.fill('设备C');
    await input.press('Enter');
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.customTable
            .getDataSource()
            .slice(0, 5)
            .map((row) => row.project),
        ),
      )
      .toEqual(['设备C', '设备C', '设备C', '设备C', '设备B']);
    await page.evaluate(() => window.customTable.executeCommand('undo'));
    expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.project)).toBe('设备A');
  });

test('合并区滚动后编辑框贴合剩余可见高度，草稿可以取消', async ({ page }) => {
  await page.locator('.et-body-table tr[data-view-index="0"] [data-field=project]').dblclick();
  const input = page.getByRole('textbox', { name: '编辑项目' });
  await input.fill('设备C');
  await page.locator('.et-body-viewport').evaluate((body) => {
    body.scrollTop = 55;
    body.dispatchEvent(new Event('scroll'));
  });
  await expect(input).toHaveValue('设备C');
  const contained = await page.evaluate(() => {
    const editor = document.querySelector('.et-editor')!.getBoundingClientRect(),
      body = document.querySelector('.et-body-viewport')!.getBoundingClientRect();
    return editor.top >= body.top - 1 && editor.bottom <= body.bottom + 1 && editor.height > 80;
  });
  expect(contained).toBe(true);
  await input.press('Escape');
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.project)).toBe('设备A');
});

test('显式高行的普通文本编辑框使用整格高度和原有对齐', async ({ page }) => {
  await page.evaluate(() => {
    window.customTable.updateConfig({
      rowHeight: 76,
      columns: [
        { field: 'name', title: '名称', width: 190, align: 'right', editable: true },
        { field: 'tail', title: '其他', width: 900 },
      ],
    });
  });
  const cell = page.locator('.et-body-table [data-field=name]').first();
  await cell.dblclick();
  const input = page.getByRole('textbox', { name: '编辑名称' });
  await expect(input).toHaveCSS('text-align', 'right');
  const editor = await page.locator('.et-editor').boundingBox(),
    bounds = await cell.boundingBox();
  if (!editor || !bounds) throw new Error('文本编辑框或单元格不可见');
  expect(Math.abs(editor.height - bounds.height - 1)).toBeLessThan(0.01);
  expect(Math.abs(editor.y - bounds.y + 1)).toBeLessThan(0.01);
  await input.fill('高行文本');
  await input.press('Enter');
  await expect
    .poll(() => page.evaluate(() => window.customTable.getDataSource()[0]!.name))
    .toBe('高行文本');
});

test('Alt+Enter 在光标处换行并保留草稿，Ctrl+Enter 保存后可撤销', async ({ page }) => {
  await page.locator('.et-body-table tr[data-view-index="0"] [data-field=project]').dblclick();
  const input = page.getByRole('textbox', { name: '编辑项目' });
  await input.evaluate((node: HTMLInputElement) => node.setSelectionRange(2, 2));
  await input.press('Alt+Enter');
  const area = page.locator('textarea.et-editor-input');
  await expect(area).toHaveValue('设备\nA');
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.project)).toBe('设备A');
  await area.press('Control+Enter');
  await expect
    .poll(() => page.evaluate(() => window.customTable.getDataSource()[0]!.project))
    .toBe('设备\nA');
  await page.evaluate(() => window.customTable.executeCommand('undo'));
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.project)).toBe('设备A');
});
