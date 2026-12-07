// React 版送給伺服器的路由與欄位要跟伺服器（與舊版 public/app.js）一致，不然一按就 400／悄悄沒存
import { expect } from '@playwright/test';
import { admin, passwordLogin, react, test } from './server';
import { call, openApp, requestId, setup } from './board-helpers';
import { ok } from './settings-helpers';

test.skip(!react, '舊版本來就送對的欄位；這裡只驗 React 版');

test('api-contract: AI 接入模式存到 /api/ai-tools/transport', async ({ page, server }) => {
  const boss = await server.createAdmin();
  await page.goto(`${server.url}/login`);
  await passwordLogin(page, admin.username, admin.password);
  await expect(page.getByTestId('app')).toBeVisible();
  await page.goto(`${server.url}/admin/tools`);

  const row = page.locator('.pm-setrow', { hasText: 'AI 接入模式' });
  await row.locator('.ui-sel-btn').click();
  await page.locator('.ui-sel-pop').getByText('REST', { exact: true }).click();
  const saved = page.waitForResponse(
    r => r.request().method() === 'PUT' && r.url().includes('/api/ai-tools'),
  );
  await row.getByRole('button', { name: '儲存' }).click();
  const res = await saved;
  // 曾經送到 PUT /api/ai-tools（那條只收 off 陣列）→ 400
  expect(res.status(), await res.text()).toBe(200);
  expect(new URL(res.url()).pathname).toBe('/api/ai-tools/transport');
  await expect(page.getByText('已儲存 AI 接入模式')).toBeVisible();
  const tools = (await ok(server, boss, '/api/ai-tools')) as { transport: string };
  expect(tools.transport).toBe('rest');
});

test('api-contract: 流程設定的程式庫彈窗帶主要程式庫存檔，差異來源存進流程', async ({ page, server }) => {
  const boss = await server.createAdmin();
  const pj = '/api/projects/預設專案';
  const url = 'https://github.com/org/app';
  await ok(server, boss, `${pj}/repo`, 'PUT', { items: [{ name: '', url, branch: 'main', primary: true }] });
  // 舊版流程編輯器存過一次：流程裡記了這個程式庫的審查設定（沒有分支、沒有 primary）
  const wf = (await ok(server, boss, `${pj}/workflow`)) as Record<string, unknown>;
  await ok(server, boss, `${pj}/workflow`, 'PUT', {
    mode: wf.mode,
    flows: wf.flows,
    baseRevision: wf.revision,
    repositories: [
      { url, canPushBranch: false, diffSource: 'none', allowContent: false, visibility: 'local' },
    ],
  });

  await page.goto(`${server.url}/login`);
  await passwordLogin(page, admin.username, admin.password);
  await expect(page.getByTestId('app')).toBeVisible();
  await page.goto(`${server.url}/p/${encodeURIComponent('預設專案')}/settings/workflow`);
  await page.getByTestId('workflow-repos-btn').click();
  const modal = page.getByTestId('repo-editor-modal');
  await expect(modal.getByLabel('Git 網址')).toHaveValue(url);
  await expect(modal.getByLabel('主分支')).toHaveValue('main');
  await modal.locator('.ui-sel-btn').click();
  await page.locator('.ui-sel-pop').getByText('Git 遠端', { exact: true }).click();
  await modal.getByLabel('可傳程式內容').check();
  await modal.getByLabel('可推工作分支').check();

  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/repo'));
  await page.locator('button[form="repo-editor-form"]').click();
  const res = await saved;
  // 曾經只送流程裡的程式庫（沒有 primary）→ 400「程式庫格式錯誤」
  expect(res.status(), await res.text()).toBe(200);
  await expect(page.getByText('已儲存程式庫設定')).toBeVisible();

  const projects = (await ok(server, boss, '/api/projects')) as {
    items: { id: string; repositories: { url: string; branch: string; primary: boolean }[] }[];
  };
  const repos = projects.items.find(p => p.id === '預設專案')!.repositories;
  expect(repos).toEqual([expect.objectContaining({ url, branch: 'main', primary: true })]);
  // 差異來源、可傳內容、可推分支只有流程設定（PUT /workflow）會存
  const after = (await ok(server, boss, `${pj}/workflow`)) as { repositories: unknown[] };
  expect(after.repositories).toEqual([
    expect.objectContaining({ url, diffSource: 'git', allowContent: true, canPushBranch: true }),
  ]);
});

test('api-contract: 清空群聊顯示正確則數並帶專案名稱確認', async ({ page, server }) => {
  const boss = await server.createAdmin();
  const pj = '/api/projects/預設專案';
  for (const n of [1, 2]) {
    await ok(server, boss, '/api/messages', 'POST', {
      requestId: `clr-${n}`,
      project: '預設專案',
      text: `第 ${n} 則`,
    });
  }
  const before = (await ok(server, boss, `${pj}/messages/clear-preview`)) as { counts: { messages: number } };
  expect(before.counts.messages).toBeGreaterThanOrEqual(2);

  await page.goto(`${server.url}/login`);
  await passwordLogin(page, admin.username, admin.password);
  await expect(page.getByTestId('app')).toBeVisible();
  await page.goto(`${server.url}/p/${encodeURIComponent('預設專案')}/settings/basics`);
  const clears: { status: number; body: unknown }[] = [];
  page.on('requestfinished', async r => {
    if (r.method() !== 'POST' || !r.url().endsWith('/messages/clear')) return;
    const res = await r.response();
    clears.push({ status: res!.status(), body: JSON.parse(r.postData() || '{}') });
  });
  await page.locator('[data-clear-project-chat]').click();
  const confirm = page.locator('.confirm-root');
  // 曾經讀不存在的 d.count，永遠顯示 0 則
  await expect(confirm).toContainText(`${before.counts.messages} 則訊息`);
  await confirm.getByTestId('confirm-expect').fill('預設專案');
  await confirm.getByTestId('confirm-ok').click();

  const reauth = page.locator('#device-reauth');
  await expect(reauth.locator('input[type=password]')).toBeVisible();
  await reauth.locator('input[type=password]').fill(admin.password);
  await page.locator('button[form="device-reauth"]').click();

  await expect.poll(() => clears.at(-1)?.status).toBe(200);
  expect(clears.at(-1)?.body).toEqual({ confirmName: '預設專案' });
  await expect(page.getByText('已清空群聊')).toBeVisible();
  const after = (await ok(server, boss, `${pj}/messages/clear-preview`)) as { counts: { messages: number } };
  expect(after.counts.messages).toBe(0);
});

// 沒帶 project 也行：伺服器發文帶 cardId 時用卡片的專案（core.js POST /api/messages），這裡守住不要變成 PROJECT_REQUIRED
test('api-contract: 屬於多個專案時在 [需確認] 留決策意見', async ({ page, server }) => {
  const s = await setup(server, ['預設專案', '第二專案']);
  const me = (await call(server, s.token, '/api/me')) as { projects?: string[] };
  expect(me.projects?.length ?? 0).toBeGreaterThan(1); // 屬於多個專案：沒帶 project 會被擋 PROJECT_REQUIRED
  const card = await call(server, s.ai, '/api/cards', 'POST', {
    requestId: requestId(),
    project: '預設專案',
    type: '決策',
    title: '要不要上線',
    question: '要現在上線嗎？',
    options: ['上線', '先不要'],
    deciderId: s.meId,
  });
  const asked = await call(server, s.ai, '/api/messages', 'POST', {
    requestId: requestId(),
    project: '預設專案',
    text: `[需確認] 請看 ${card.cardId}`,
    recipientIds: [s.meId],
  });
  await openApp(page, server, '/p/main/messages');
  const msg = page.locator(`#msg-${asked.messageId}`);
  await msg.locator('textarea').fill('先看看風險');
  const sent = page.waitForResponse(
    r => r.request().method() === 'POST' && r.url().endsWith('/api/messages'),
  );
  await msg.locator('[data-q-send]').click();
  const res = await sent;
  expect(res.status(), await res.text()).toBe(201);
  await expect
    .poll(async () => {
      const list = await call(server, s.token, '/api/messages?limit=20');
      return (list.items as { replyToMessageId?: string; text: string; project?: string }[]).find(
        m => m.replyToMessageId === asked.messageId,
      );
    })
    .toMatchObject({ text: `[回覆] ${card.cardId}（決策意見）：先看看風險`, project: '預設專案' });
});
