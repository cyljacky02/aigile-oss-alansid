// 卡片抽屜送出的欄位要跟伺服器（與舊版 public/app.js）一致：
// React 版曾經回覆審查不帶 version／roundId（409 VERSION_MISMATCH）、加關聯送 targetCardId／relation（400）、
// 待確認的卡按「驗收通過」打 /verify（409 NOT_DONE，只收已完成的卡）
import { expect } from '@playwright/test';
import { call, openApp, requestId, reviewCard, setup } from './board-helpers';
import { react, test } from './server';

test.skip(!react, '只測 React 版送出的欄位');

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const cardUrl = (id: string) => `/p/${encodeURIComponent('預設專案')}/work#card/${encodeURIComponent(id)}`;

test('card-api-contract: 卡上回覆審查帶送審的 version 與 roundId，伺服器收下', async ({ page, server }) => {
  const s = await setup(server);
  const card = await call(server, s.ai, '/api/cards', 'POST', {
    requestId: requestId(),
    project: '預設專案',
    title: '回覆審查卡',
    ownerId: s.aiId,
    status: '進行中',
  });
  await call(server, s.ai, `/api/cards/${card.cardId}/review-request`, 'POST', {
    version: SHA,
    note: '改了匯出欄位；測試全過',
    isCode: true,
    reviewerId: s.meId,
  });
  const before = await call(server, s.token, `/api/cards/${card.cardId}`);
  expect(before.review.state).toBe('waiting');

  await openApp(page, server, cardUrl(card.cardId));
  const box = page.locator('#card-drawer [data-rv-card]');
  await box.getByRole('button', { name: '通過', exact: true }).click();
  const modal = page.locator('.modal', { has: page.locator('#rv-answer-form') });
  await modal.locator('textarea').fill('看過了，可以');
  const sent = page.waitForResponse(
    r => r.url().endsWith(`/api/cards/${card.cardId}/review`) && r.request().method() === 'POST',
  );
  await modal.getByRole('button', { name: '送出' }).click();
  const res = await sent;
  expect(res.status(), await res.text()).toBe(200);
  expect(JSON.parse(res.request().postData() || '{}')).toMatchObject({
    version: SHA,
    roundId: before.review.roundId,
    result: 'pass',
  });

  const after = await call(server, s.token, `/api/cards/${card.cardId}`);
  expect(after.review.state).toBe('passed');
  await expect(box).toHaveClass(/rv-passed/);
  // 回覆審查回的不是整張卡（只有 cardId、result、state、messageId），不能蓋進看板快取，否則卡片從看板消失
  await page.waitForTimeout(500);
  await expect(page.locator(`[data-card="${card.cardId}"]`, { hasText: '回覆審查卡' }).first()).toBeVisible();
});

test('card-api-contract: 加關聯送 kind 與 cardId，伺服器建立前置卡', async ({ page, server }) => {
  const token = await server.createAdmin();
  const make = (title: string) =>
    call(server, token, '/api/cards', 'POST', { requestId: requestId(), project: '預設專案', title });
  const a = await make('要等別人的卡');
  const b = await make('前置卡');

  await openApp(page, server, cardUrl(a.cardId));
  await page.locator('#card-drawer [data-act="link-add"]').click();
  const modal = page.locator('.modal', { hasText: '管理卡片關聯' });
  await modal.locator('.ui-sel-btn').click();
  await page.locator('.ui-sel-pop .ui-sel-opt[data-value="blockedBy"]').click();
  await modal.getByPlaceholder('PLAT-123').fill(b.cardId);
  const sent = page.waitForResponse(
    r => r.url().endsWith(`/api/cards/${a.cardId}/links`) && r.request().method() === 'POST',
  );
  await modal.getByRole('button', { name: '加入關聯' }).click();
  const res = await sent;
  expect(res.status(), await res.text()).toBe(201);
  expect(JSON.parse(res.request().postData() || '{}')).toEqual({ kind: 'blockedBy', cardId: b.cardId });

  const links = await call(server, token, `/api/cards/${a.cardId}/links`);
  expect(links.links.blockedBy.map((x: { cardId: string }) => x.cardId)).toEqual([b.cardId]);
  const back = await call(server, token, `/api/cards/${b.cardId}/links`);
  expect(back.links.blocks.map((x: { cardId: string }) => x.cardId)).toEqual([a.cardId]);
  await expect(page.locator('#card-drawer [data-testid="card-links"]')).toContainText(b.cardId);
  await expect(page.locator(`[data-card="${a.cardId}"]`, { hasText: '要等別人的卡' }).first()).toBeVisible();
});

test('card-api-contract: 待確認的卡按驗收通過，改成已完成（跟舊版一樣 PATCH status）', async ({
  page,
  server,
}) => {
  const s = await setup(server);
  const card = await reviewCard(server, s, '預設專案', '等我驗收的卡');
  expect(card.status).toBe('待確認');

  await openApp(page, server, cardUrl(card.cardId));
  const sent = page.waitForResponse(
    r => r.url().endsWith(`/api/cards/${card.cardId}`) && r.request().method() === 'PATCH',
  );
  // 送錯路徑時會打 /verify 並回 409 NOT_DONE；這裡順便記下有沒有打到 /verify
  const verifyCalls: number[] = [];
  page.on('response', r => {
    if (r.url().endsWith(`/api/cards/${card.cardId}/verify`)) verifyCalls.push(r.status());
  });
  await page.getByTestId('card-verify-btn').click();
  const res = await Promise.race([sent, page.waitForTimeout(5000).then(() => null)]);
  expect(verifyCalls, '不應打 /verify（只收已完成的卡）').toEqual([]);
  expect(res, '應送 PATCH /api/cards/:id').not.toBeNull();
  expect(JSON.parse(res!.request().postData() || '{}')).toEqual({ status: '已完成', version: card.version });
  expect(res!.status(), await res!.text()).toBe(200);

  const after = await call(server, s.token, `/api/cards/${card.cardId}`);
  expect(after.status).toBe('已完成');
  await expect(page.getByTestId('card-verify-btn')).toHaveCount(0);
  await expect(page.getByText('卡片要先是「已完成」才能標為已驗證')).toHaveCount(0);
});
