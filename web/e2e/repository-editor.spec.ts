// 原 scripts/repository-editor-test.js：滑鼠拖曳排序、移除主要程式庫、讀取金鑰存得進去、取消還原草稿
// 鍵盤排序、最多五個、連線測試結果跟著列走在 settings-migrated.spec.ts
import { expect } from '@playwright/test';
import { test } from './server';
import { ok, tokenLogin } from './settings-helpers';

test('程式庫設定：拖曳排序、主要程式庫遞補、儲存讀取金鑰、取消草稿', async ({ page, server }) => {
  const token = await server.createAdmin();
  const endpoint = `/api/projects/${encodeURIComponent('預設專案')}/repo`;
  await ok(server, token, endpoint, 'PUT', {
    items: [
      { name: 'Frontend', url: 'https://github.com/example/web', branch: 'main', primary: true },
      { name: 'Backend', url: 'https://github.com/example/api', branch: 'stable', primary: false },
    ],
  });
  const saved = async () =>
    (await ok(server, token, '/api/projects')).items.find(
      (p: { repositories?: unknown[] }) => p.repositories?.length,
    ).repositories as { name: string; primary: boolean; hasReadKey?: boolean }[];

  await tokenLogin(page, server, token, '/p/main/settings/repositories');
  const rows = page.locator('#repo-form .repo-row');
  const names = rows.locator('input[name=name]');
  await expect(rows).toHaveCount(2);

  await rows.nth(0).locator('.repo-grip').hover();
  await page.mouse.down();
  await rows.nth(1).locator('.repo-grip').hover();
  await page.mouse.up();
  await expect(names.nth(0)).toHaveValue('Backend');

  // 移除主要的 Frontend（拖曳後在第二列），主要要遞補給剩下的 Backend
  await rows.nth(1).locator('[data-remove]').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('input[name=primary]')).toBeChecked();

  await rows.locator('input[name=readKey]').fill('ghp_fakeSavedKey');
  await page.locator('#repo-form [data-settings-save]').click();
  await expect
    .poll(async () => (await saved()).map(r => [r.name, r.primary, r.hasReadKey]))
    .toEqual([['Backend', true, true]]);
  // 不用重新整理：欄位清空、顯示已設定、畫面沒有未儲存的變更
  const key = rows.locator('input[name=readKey]');
  await expect(key).toHaveValue('');
  await expect(key).toHaveAttribute('placeholder', /已設定/);
  await expect(page.locator('#repo-form [data-settings-save]')).toBeDisabled();

  await page.reload();
  await expect(rows.locator('input[name=readKey]')).toHaveValue('');
  await expect(rows.locator('input[name=readKey]')).toHaveAttribute('placeholder', /已設定/);
  await names.fill('Draft');
  await page.locator('#repo-form').getByRole('button', { name: '取消' }).click();
  await expect(names).toHaveValue('Backend');
});
