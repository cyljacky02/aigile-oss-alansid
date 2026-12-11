// 個人設定各分頁與我的裝置（舊版 openSettings、openDevices、openApi）
import { expect } from '@playwright/test';
import { react, test } from './server';
import { ok, tokenLogin } from './settings-helpers';

// 只有 React 版有這些畫面；舊版沒有，跑下去會卡到逾時（CI 曾因此超過 40 分鐘）
test.skip(process.env.WEB !== 'react', '舊版沒有這個畫面');

test.use({ actionTimeout: 20_000 });

test('personal-settings: 分頁、介紹、代理、我的角色、裝置、登入碼', async ({ page, server }) => {
  test.setTimeout(150_000);
  const boss = await server.createAdmin();
  const mate = (await server.post('/api/join', { name: '林小美', role: 'PG' })) as {
    token: string;
    participant: { participantId: string };
  };
  const me = (await ok(server, boss, '/api/me')) as { participantId: string; projects: string[] };
  const main = me.projects[0]!;
  await ok(server, boss, `/api/participants/${mate.participant.participantId}/projects`, 'PUT', {
    projects: [main],
  });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await tokenLogin(page, server, boss, `/p/${encodeURIComponent(main)}/messages`);
  const open = async () => {
    await page.getByRole('button', { name: '王小明 的個人選單' }).click();
    await page.getByRole('menuitem', { name: /個人設定/ }).click();
  };
  await open();
  const modal = page.getByTestId('personal-settings-modal');
  await expect(modal.locator('[role=tab]')).toHaveCount(7);
  await expect(modal.locator('[data-theme-opt]').first()).toBeFocused();
  await expect(modal).toContainText('側欄深色、內容白底');
  await modal.locator('[data-style-opt=c]').click();
  await expect.poll(async () => (await ok(server, boss, '/api/me')).prefs?.style).toBe('c');
  await modal.locator('#st-messages').click();
  await modal.locator('#set-mine').click();
  await expect(modal.locator('#set-mine')).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('aigile-switch-only-mine'))).toBe('1');

  // 方向鍵切分頁
  await modal.locator('#st-look').click();
  await modal.locator('#st-look').focus();
  await page.keyboard.press('ArrowDown');
  await expect(modal.locator('#st-messages')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(modal.locator('#st-notify')).toHaveAttribute('aria-selected', 'true');
  // 這個測試站沒設推播金鑰：開關不能按，並說明原因
  await expect(modal.locator('#set-push')).toBeDisabled();
  await expect(modal.getByTestId('notify-section')).toContainText('這個站還沒設定推播金鑰');
  await page.keyboard.press('ArrowDown');
  await expect(modal.locator('#st-me')).toHaveAttribute('aria-selected', 'true');

  // 我的介紹與 AI 建議
  await modal.getByPlaceholder('例如：釐清需求').fill('釐清需求');
  await modal.locator('[data-save]').click();
  await expect
    .poll(async () => JSON.stringify(await ok(server, boss, '/api/me/intro')))
    .toContain('釐清需求');
  await expect(modal.locator('.intro-preview')).toContainText('釐清需求');

  // 代理同意
  await modal.locator('#st-delegation').click();
  await modal.locator('select[name=toId]').selectOption(mate.participant.participantId);
  await modal.locator('[data-del-until]').click();
  await page.locator('[data-del-preset=tomorrow]').click();
  await modal.getByRole('button', { name: '儲存代理' }).click();
  await expect(modal.locator('.del-list li')).toContainText('林小美');
  await modal.locator('.del-list [data-del-end]').click();
  await expect
    .poll(async () =>
      (await ok(server, boss, '/api/me/delegation')).delegations.some((d: { active?: boolean }) => d.active),
    )
    .toBe(false);

  // 我的專案：角色
  await modal.locator('#st-proj').click();
  await expect(modal.locator('.proj-row').first()).toContainText('王小明（我）');
  await modal.locator(`[data-myrole="${main}"]`).selectOption('QA');
  await modal.locator('#st-acct').click();
  await expect(page.locator('.confirm-root')).toContainText('有還沒儲存的修改');
  await (
    react ? page.getByTestId('confirm-cancel') : page.locator('.confirm-root .modal-foot [data-close]')
  ).click();
  await modal.locator('#my-roles-save').click();
  await expect.poll(async () => (await ok(server, boss, '/api/me')).projectRoles?.[main]).toBe('QA');

  // 帳號：裝置、API 資訊與登入碼
  await modal.locator('#st-acct').click();
  await modal.locator('[data-set-open=devices]').click();
  const devices = page.getByRole('dialog').filter({ has: page.locator('.dev-list') });
  await expect(devices).toContainText('不認得的裝置');
  await devices.locator('[data-dev-pair]').click();
  await expect(devices.locator('.pair-code')).toBeVisible();
  await expect(devices).toContainText('登入頁選「配對裝置」');
  await page.keyboard.press('Escape');
  if (!react) {
    await open();
    await modal.locator('#st-acct').click();
  }
  await modal.locator('[data-set-open=api]').click();
  await expect(page.locator('#my-token')).toContainText('已設定');
  await page.locator('#tok-show').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.locator('#tok-copy')).toBeVisible();
  const code = (await page.locator('#my-token').textContent())!.trim();
  await ok(server, code, '/api/me');
  await page.locator('#api-qr').click();
  const qrCodeResponse = page.waitForResponse(
    response => response.url().endsWith('/api/me/login-code') && response.request().method() === 'POST',
  );
  await page.getByTestId('confirm-ok').click();
  await expect(page.locator('.qr img').or(page.getByText('QR Code 元件載入失敗'))).toBeVisible();

  // 掃 QR 又產生了一組新的，後面用最新的呼叫
  const latest = react
    ? (await page.locator('#my-token').textContent())!.trim()
    : (await (await qrCodeResponse).json()).code;
  expect(latest).not.toBe(code);

  // 記住上次分頁
  await page.reload();
  await page.getByRole('button', { name: '王小明 的個人選單' }).waitFor();
  await open();
  await expect(page.locator('#st-acct')).toHaveAttribute('aria-selected', 'true');

  // 頭像列在「個人資料」；我的角色下拉可以找自己的 AI 討論新角色
  await modal.locator('#st-me').click();
  await expect(modal.locator('[data-change-avatar]')).toBeVisible();
  await ok(server, latest, `/api/projects/${encodeURIComponent(main)}/dm`, 'PUT', { on: true });
  await ok(server, latest, '/api/my-ais', 'POST', {
    projects: [main],
    roleKey: 'PG',
    role: '程式開發',
    name: '小明的助手',
    duties: 'x',
    style: 'x',
    autonomy: 'x',
    mustConfirm: 'x',
    handoff: 'x',
  });
  await page.reload();
  await open();
  await modal.locator('#st-proj').click();
  await modal.locator(`[data-myrole="${main}"]`).selectOption('__ai');
  await expect(page.locator('#dm-input')).toHaveValue('我想要一個新角色：');
  expect(errors).toEqual([]);
});

test('all-project read-only settings keep device logout without account writes', async ({ page, server }) => {
  const boss = await server.createAdmin();
  const me = (await ok(server, boss, '/api/me')) as { projects: string[] };
  const project = me.projects[0]!;
  const member = (await server.post('/api/join', { name: 'ReadOnly', role: 'BA' })) as {
    token: string;
    participant: { participantId: string };
  };
  const id = member.participant.participantId;
  await ok(server, boss, `/api/participants/${id}/projects`, 'PUT', { projects: [project] });
  await ok(server, boss, '/api/members/matrix', 'PUT', {
    changes: [{ id, readOnlyIn: [project] }],
  });

  await tokenLogin(page, server, member.token, `/p/${encodeURIComponent(project)}/messages`);
  await page.getByRole('button', { name: 'ReadOnly 的個人選單' }).click();
  await page.getByRole('menuitem', { name: /個人設定/ }).click();
  const modal = page.locator('.set-tabs-wrap');
  await modal.locator('#st-look').click();
  await expect(modal.locator('[data-style-opt=c]')).toBeDisabled();
  await expect(modal.locator('[data-theme-opt=dark]')).toBeEnabled();

  await modal.locator('#st-acct').click();
  await expect(modal.locator('[data-set-open=api], #set-leave, input[type=password]')).toHaveCount(0);
  await modal.locator('[data-set-open=devices]').click();
  const devices = page.getByRole('dialog').filter({ has: page.locator('.dev-list') });
  await expect(devices).toBeVisible();
  await expect(devices.locator('[data-dev-pair]')).toHaveCount(0);
});
