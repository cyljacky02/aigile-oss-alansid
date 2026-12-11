// 裝起來的 app：只有訊息／活動／卡片／我；在卡片底部按同意、驗收；瀏覽器開網站不變
import { expect, type Page } from '@playwright/test';
import { call, requestId, setup } from './board-helpers';
import { admin, passwordLogin, react, test, type Server } from './server';

const PROJECT = '預設專案';

async function openInstalled(page: Page, server: Server) {
  await page.addInitScript(() => localStorage.setItem('aigile-lang', 'zh'));
  await page.goto(`${server.url}/?app=1`);
  await passwordLogin(page, admin.username, admin.password);
  await expect(page.getByTestId('app-shell')).toBeVisible();
}

const SHA = 'a1'.repeat(20);

/** 一張停在「部署」等管理員同意的流程卡：AI 已經交了版本 */
async function approvalCard(server: Server, token: string, meId: string, ai: string, aiId: string) {
  const P = encodeURIComponent(PROJECT);
  await call(server, token, `/api/projects/${P}/flow-v2`, 'PUT', { on: true });
  const wf = await call(server, token, `/api/projects/${P}/workflow`);
  await call(server, token, `/api/projects/${P}/workflow`, 'PUT', {
    mode: 'configured',
    baseRevision: wf.revision,
    repositories: [],
    flows: [
      {
        id: 'app',
        name: 'app',
        cardTypes: [],
        isDefault: true,
        emergency: false,
        steps: [
          {
            id: 'deploy',
            name: '部署',
            action: 'deploy',
            version: 2,
            scope: 'card',
            assignee: { kind: 'person', id: aiId },
            completion: 'manual',
            skipWhen: 'never',
            dependsOn: [],
            approval: { required: true, count: 1, allowAuthor: false, eligibleIds: [meId] },
            conditions: {
              before: [],
              pass: [
                {
                  id: 'c1',
                  type: 'check',
                  items: [{ key: 'sha', label: '版本', ref: 'sha' }],
                  onMissing: 'block',
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const card = (await call(server, token, '/api/cards', 'POST', {
    requestId: requestId(),
    project: PROJECT,
    title: '首頁加深色模式',
    status: '進行中',
  })) as { cardId: string };
  await call(server, ai, `/api/cards/${card.cardId}/steps/deploy/report`, 'POST', {
    conditionId: 'c1',
    items: [{ key: 'sha', value: SHA }],
  });
  return card;
}

test('installed app shows only four sections, the website stays as it was', async ({ page, server }) => {
  test.skip(!react, 'React 版才有 app 畫面');
  await setup(server);
  await page.setViewportSize({ width: 390, height: 844 });
  await openInstalled(page, server);
  const tabs = page.locator('.ax-nav [data-tab]');
  await expect(tabs).toHaveText([/訊息/, /活動/, /卡片/, /我/]);
  await expect(page.getByTestId('chats')).toBeVisible();
  await tabs.nth(1).click();
  await expect(page.getByTestId('activity')).toBeVisible();
  await tabs.nth(2).click();
  await expect(page.getByTestId('my-cards')).toBeVisible();
  await page.getByRole('button', { name: '看板' }).click();
  await expect(page.getByTestId('board-columns')).toBeVisible();
  await tabs.nth(3).click();
  await expect(page.getByTestId('app-me')).toContainText('在這台裝置收通知');

  // 切回網站：原本的畫面，沒有下方分頁
  await page.goto(`${server.url}/?app=0`);
  await expect(page.getByTestId('app')).toBeVisible();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  await expect(page.locator('.ax-nav, .m-tabs')).toHaveCount(0);
});

test('approve a deploy from the bottom of the card', async ({ page, server }) => {
  test.skip(!react, 'React 版才有 app 畫面');
  const s = await setup(server);
  const card = await approvalCard(server, s.token, s.meId, s.ai, s.aiId);
  await page.setViewportSize({ width: 390, height: 844 });
  await openInstalled(page, server);
  await page.goto(`${server.url}/cards#card/${card.cardId}`);
  const screen = page.getByTestId('app-card');
  await expect(screen).toContainText('現在要做');
  await expect(screen).toContainText(`版本 ${SHA.slice(0, 7)}`);
  await expect(screen.locator('.ax-line li')).toHaveCount(1);
  await screen.getByRole('button', { name: '同意部署' }).click();
  await expect(screen.locator('[data-act="app-agree"]')).toHaveCount(0);
});

test('accept a finished card, on a desktop-size window', async ({ page, server }) => {
  test.skip(!react, 'React 版才有 app 畫面');
  const s = await setup(server);
  const made = await call(server, s.ai, '/api/cards', 'POST', {
    requestId: requestId(),
    project: PROJECT,
    title: '版本說明寫好了',
    ownerId: s.aiId,
    status: '進行中',
  });
  await call(server, s.ai, `/api/cards/${made.cardId}`, 'PATCH', {
    status: '待確認',
    waitForId: s.meId,
    version: made.version,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openInstalled(page, server);
  await page.locator('.ax-nav [data-tab="activity"]').click();
  await page.getByRole('button', { name: '看卡片並同意' }).first().click();
  // 寬畫面：清單和內容並排
  await expect(page.getByTestId('activity')).toBeVisible();
  await page.locator('[data-act="app-accept"]').click();
  await expect
    .poll(async () => (await call(server, s.token, `/api/cards/${made.cardId}`)).status)
    .toBe('已完成');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
});
