// 頁面程式用到才下載（shared/lazy.tsx）：部署新版後舊分頁抓不到程式檔要能自己恢復、不會一直重整；
// 訊息頁還在下載時按「@ 提及」也要接到輸入框
import { expect, type Page } from '@playwright/test';
import { call, openApp, setup } from './board-helpers';
import { test } from './server';

const MESSAGES_CHUNK = /\/assets\/messages-screen-[\w-]+\.js$/;

async function countLoads(page: Page) {
  let loads = 0;
  page.on('load', () => loads++);
  return () => loads;
}

test('a missing page chunk after a deploy reloads once and then opens the page', async ({ page, server }) => {
  await setup(server);
  let missing = 1; // 第一次要訊息頁的程式檔時回 404（像部署後舊檔名不見了）
  await page.route(MESSAGES_CHUNK, route =>
    missing-- > 0 ? route.fulfill({ status: 404, body: 'Not found' }) : route.continue(),
  );
  await openApp(page, server, '/p/main/overview');
  await page.getByTestId('nav-messages').first().click();
  await expect(page).toHaveURL(/\/p\/main\/messages/);
  await expect(page.locator('#input')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('page-load-failed')).toHaveCount(0);
});

test('a chunk that keeps failing shows a reload button instead of reloading forever', async ({
  page,
  server,
}) => {
  await setup(server);
  await page.route(MESSAGES_CHUNK, route => route.fulfill({ status: 404, body: 'Not found' }));
  await openApp(page, server, '/p/main/overview');
  const loads = await countLoads(page);
  await page.getByTestId('nav-messages').first().click();
  const failed = page.getByTestId('page-load-failed');
  await expect(failed).toBeVisible({ timeout: 20_000 });
  await expect(failed.getByRole('button', { name: '重新整理' })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(loads()).toBe(1); // 只自動重整一次
  // 別的頁照常能開
  await page.getByTestId('nav-overview').first().click();
  await expect(failed).toHaveCount(0);
});

test('@ mention from the team page reaches the composer even while the messages page is still downloading', async ({
  page,
  server,
}) => {
  const { token } = await setup(server);
  // 專案裡還沒寫介紹的同事，團隊頁才有「提醒他寫」（@ 提及）
  const coworker = await server.post('/api/join', { name: '陳建宏', role: 'BA' });
  await call(server, token, `/api/projects/${encodeURIComponent('預設專案')}/members`, 'POST', {
    participantIds: [coworker.participant.participantId],
  });
  await page.route(MESSAGES_CHUNK, async route => {
    await new Promise(done => setTimeout(done, 2500)); // 比舊版重試的 2 秒久
    await route.continue();
  });
  await openApp(page, server, '/p/main/team');
  const row = page.locator('details', { hasText: '陳建宏' }).first();
  await row.locator('summary').click();
  const mention = row.locator('[data-team-mention]').first();
  await expect(mention).toBeVisible();
  const tag = await mention.getAttribute('data-team-mention');
  await mention.click();
  await expect(page.locator('#input')).toHaveValue(new RegExp(`@${tag} $`), { timeout: 20_000 });
});
