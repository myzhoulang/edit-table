import { expect, test } from '@playwright/test';
import type { Row } from '../packages/core/src/types';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.et-body-table tr[data-kind=record]').first()).toBeVisible();
  await page.evaluate(async () => {
    const path = '/packages/core/src/index.ts';
    const core: typeof import('../packages/core/src/index') = await import(path);
    window.table.destroy();
    document.body.innerHTML =
      '<div id="scroll-host" style="width:640px;margin:80px 40px"></div><button id="outside">外部按钮</button>';
    window.customTable = core.createTable<Row>(
      document.querySelector<HTMLElement>('#scroll-host')!,
      {
        rowKey: 'id',
        height: 300,
        getPopupContainer: () => document.body,
        dataSource: Array.from({ length: 2000 }, (_, index) => ({
          id: `r${index}`,
          group: index < 20 ? '这是一段需要省略显示的合并分类名称'.repeat(3) : `组 ${index}`,
          name: `记录 ${index}`,
          right: '右对齐内容'.repeat(10),
          center: '居中内容'.repeat(10),
          tail: '末尾内容',
        })),
        config: {
          rowPinning: true,
          virtualization: { threshold: 20, overscan: 2 },
          columns: [
            { field: 'group', title: '分类', width: 100, fixed: 'left' },
            { field: 'name', title: '名称', width: 160, editable: true },
            { field: 'right', title: '右对齐', width: 120, align: 'right' },
            { field: 'center', title: '居中', width: 120, align: 'center' },
            { field: 'tail', title: '末尾', width: 900, editable: true },
          ],
          groups: [{ key: 'group', fields: ['group'] }],
          merges: { vertical: [{ column: 'group', by: 'group' }] },
        },
      },
    );
  });
});

test('普通、合并与固定行的长文本显示省略号，保持完整数据、对齐与悬浮提示', async ({ page }) => {
  const longText = '需要完整保存但在单元格内省略显示的文本。'.repeat(12);
  await page.evaluate((name: string) => {
    window.customTable.updateFields([{ rowKey: 'r0', fields: { name } }]);
    window.customTable.pinRow(0);
  }, longText);
  for (const selector of [
    '.et-body-table [data-field=name] .et-cell-text',
    '.et-merged-content .et-cell-text',
    '.et-pinned .et-cell-text',
  ]) {
    const text = page.locator(selector).first();
    await expect(text).toHaveCSS('display', 'block');
    await expect(text).toHaveCSS('text-overflow', 'ellipsis');
    expect(await text.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  }
  await expect(page.locator('.et-body-table [data-field=right] .et-cell-text').first()).toHaveCSS(
    'text-align',
    'right',
  );
  await expect(page.locator('.et-body-table [data-field=center] .et-cell-text').first()).toHaveCSS(
    'text-align',
    'center',
  );
  const cell = page.locator('.et-body-table [data-field=name]').first();
  await cell.hover();
  await expect(page.getByRole('tooltip')).toHaveText(longText);
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.name)).toBe(longText);
});

test('多行草稿在横纵滚动及虚拟窗口切换后保持可见，保存仍写回原记录', async ({ page }) => {
  await page.locator('.et-body-table [data-field=name]').first().dblclick();
  await page.getByRole('button', { name: '展开多行编辑', exact: true }).click();
  const area = page.getByRole('textbox', { name: '编辑名称' });
  await area.fill('未保存的第一行\n未保存的第二行');
  await page.locator('.et-body-viewport').evaluate((body) => {
    body.scrollTop = 20_000;
    body.dispatchEvent(new Event('scroll'));
  });
  await page.locator('.et-horizontal-scroll').evaluate((scroll) => {
    scroll.scrollLeft = 600;
    scroll.dispatchEvent(new Event('scroll'));
  });
  await expect(page.locator('tr[data-view-index="0"]')).not.toBeInViewport();
  expect(await page.locator('.et-body-table tr[data-kind=record]').count()).toBeLessThan(30);
  await expect(area).toBeVisible();
  await expect(area).toHaveValue('未保存的第一行\n未保存的第二行');
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.name)).toBe('记录 0');
  const contained = await page.evaluate(() => {
    const editor = document.querySelector('.et-editor')!.getBoundingClientRect(),
      body = document.querySelector('.et-body-viewport')!.getBoundingClientRect();
    return (
      editor.left >= body.left - 1 &&
      editor.right <= body.right + 1 &&
      editor.top >= body.top - 1 &&
      editor.bottom <= body.bottom + 1
    );
  });
  expect(contained).toBe(true);
  await area.fill('滚动后继续修改\n完整保留');
  await page.getByRole('button', { name: '保存文本', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.customTable.getDataSource()[0]!.name))
    .toBe('滚动后继续修改\n完整保留');
  expect(await page.evaluate(() => window.customTable.getDataSource()[1]!.name)).toBe('记录 1');
});

test('操作横向滚动条保留编辑器，滚动后取消仍不写入草稿', async ({ page }) => {
  await page.locator('.et-body-table [data-field=name]').first().dblclick();
  const input = page.getByRole('textbox', { name: '编辑名称' });
  await input.fill('草稿');
  const scrollbar = page.locator('.et-horizontal-scroll'),
    bounds = await scrollbar.boundingBox();
  if (!bounds) throw new Error('横向滚动条不可见');
  await scrollbar.click({ position: { x: bounds.width - 20, y: bounds.height / 2 } });
  await expect(input).toBeVisible();
  await expect(input).toHaveValue('草稿');
  await input.press('Escape');
  expect(await page.evaluate(() => window.customTable.getDataSource()[0]!.name)).toBe('记录 0');
});

test('自动行高继续换行，源记录删除后关闭编辑器', async ({ page }) => {
  await page.evaluate(() => {
    window.customTable.updateConfig({
      rowHeight: 'auto',
      columns: [{ field: 'name', title: '名称', width: 160, editable: true }],
    });
    window.customTable.updateFields([
      { rowKey: 'r0', fields: { name: '自动换行内容。'.repeat(100) } },
    ]);
  });
  const cell = page.locator('.et-body-table [data-field=name]').first();
  await expect(cell.locator('.et-cell-text')).toHaveCSS('white-space', 'normal');
  expect((await cell.boundingBox())!.height).toBeGreaterThan(60);
  await cell.dblclick();
  await expect(page.locator('.et-editor')).toBeVisible();
  await page.evaluate(() => window.customTable.executeCommand('deleteRows', { rowKeys: ['r0'] }));
  await expect(page.locator('.et-editor')).toHaveCount(0);
});

test('文档右侧列展开编辑时保持在表格内，目录不覆盖输入框和保存按钮', async ({ page }) => {
  await page.goto('http://127.0.0.1:5173/demos/quotation/');
  await expect(page.locator('.et-body-table')).toBeVisible();
  await page.locator('.table-demo').scrollIntoViewIfNeeded();
  await page.locator('.et-horizontal-scroll').evaluate((scroll) => {
    scroll.scrollLeft = scroll.scrollWidth;
    scroll.dispatchEvent(new Event('scroll'));
  });
  await page.locator('.et-body-table tr[data-kind=record] [data-field=remark]').first().dblclick();
  await page.getByRole('button', { name: '展开多行编辑', exact: true }).click();
  const result = await page.evaluate(() => {
    const editor = document.querySelector('.et-editor')!.getBoundingClientRect(),
      body = document.querySelector('.et-body-viewport')!.getBoundingClientRect(),
      save = document
        .querySelector<HTMLElement>('[aria-label="保存文本"]')!
        .getBoundingClientRect();
    return {
      contained: editor.right <= body.right + 1 && editor.left >= body.left - 1,
      inputOnTop: Boolean(
        document.elementFromPoint(editor.right - 12, editor.top + 12)?.closest('.et-editor'),
      ),
      saveOnTop: Boolean(
        document
          .elementFromPoint(save.left + save.width / 2, save.top + save.height / 2)
          ?.closest('[aria-label="保存文本"]'),
      ),
    };
  });
  expect(result).toEqual({ contained: true, inputOnTop: true, saveOnTop: true });
});
