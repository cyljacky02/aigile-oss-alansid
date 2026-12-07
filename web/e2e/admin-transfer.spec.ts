// 管理員設定 › 每個人的帳號 › 交接管理員：React 版曾送 participantId，伺服器讀 toId，永遠回「找不到這位人類成員」
import { expect } from '@playwright/test';
import { admin, passwordLogin, react, test } from './server';
import { ok } from './settings-helpers';

test.skip(!react, '舊版沒有這個畫面');

test('admin-transfer: 從帳號頁把管理員交給另一位人類（含再驗證身分）', async ({ page, server }) => {
  const boss = await server.createAdmin();
  const mate = (await server.post('/api/join', { name: '陳建宏', role: 'BA' })) as {
    participant: { participantId: string };
  };
  const mateId = mate.participant.participantId;

  await page.goto(`${server.url}/login`);
  await passwordLogin(page, admin.username, admin.password);
  await expect(page.getByTestId('app')).toBeVisible();
  await page.goto(`${server.url}/admin/accounts`);

  const row = page.locator('.adm-acc tr', { has: page.locator(`[data-pm-cross="${mateId}"]`) });
  await row.getByRole('button', { name: '交接管理員…' }).click();
  const first = page.waitForResponse(r => r.url().endsWith('/api/admin/transfer'));
  await page.locator('.confirm-root').getByRole('button', { name: '交接管理員' }).click();
  // 曾經在這裡回 404「找不到這位人類成員」：送出的欄位要是伺服器讀的 toId
  const res = await first;
  expect((await res.json()).error?.code).toBe('REAUTH_REQUIRED');
  expect(JSON.parse(res.request().postData() || '{}')).toEqual({ toId: mateId });

  // 敏感操作：伺服器要求再驗證身分，通過後 api() 自動重送
  const reauth = page.locator('#device-reauth');
  await expect(reauth).toBeVisible();
  await reauth.locator('input[type=password]').fill(admin.password);
  await page.locator('button[form="device-reauth"]').click();

  await expect(page.getByText('已交接管理員')).toBeVisible();
  await expect(page.getByText('找不到這位人類成員')).toHaveCount(0);
  // 交出去就不再是管理員：帳號頁從目錄消失
  await expect(page.locator('.adm-nav [data-adm="accounts"]')).toHaveCount(0);
  const projects = (await ok(server, boss, '/api/projects')) as { adminId: string };
  expect(projects.adminId).toBe(mateId);
});
