// 專案有多個程式庫時：管理員專案清單全部列出，送審的卡每個程式庫各給一個 GitHub 比較連結
import { expect, type Locator } from '@playwright/test';
import { call, openApp, requestId, setup } from './board-helpers';
import { test } from './server';

const web = 'https://github.com/example/web';
const api = 'https://github.com/example/api';

async function expectBothComparisons(scope: Locator) {
  await scope.locator('.repo-compare summary').click();
  const links = scope.locator('.repo-compare a');
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toHaveAttribute('href', `${web}/compare/main...feat%2Fexport`);
  await expect(links.nth(1)).toHaveAttribute('href', `${api}/compare/stable...feat%2Fexport`);
}

test('多個程式庫：專案清單全部列出，卡片與收件匣各給比較連結', async ({ page, server }) => {
  const s = await setup(server);
  await call(server, s.token, `/api/projects/${encodeURIComponent('預設專案')}/repo`, 'PUT', {
    items: [
      { name: 'Frontend', url: web, branch: 'main', primary: true },
      { name: 'Backend', url: api, branch: 'stable', primary: false },
    ],
  });
  const card = await call(server, s.ai, '/api/cards', 'POST', {
    requestId: requestId(),
    project: '預設專案',
    title: '兩個程式庫的卡',
    ownerId: s.aiId,
    status: '進行中',
  });
  await call(server, s.ai, `/api/cards/${card.cardId}/review-request`, 'POST', {
    version: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
    note: '改了匯出欄位',
    branch: 'feat/export',
    isCode: true,
    reviewerId: s.meId,
  });

  await openApp(page, server, '/admin/projects');
  const repos = page.locator('.pm-ptable .repo-names');
  await expect(repos.getByRole('link', { name: 'Frontend' })).toHaveAttribute('href', web);
  await expect(repos.getByRole('link', { name: 'Backend' })).toHaveAttribute('href', api);

  await page.goto(`${server.url}/p/${encodeURIComponent('預設專案')}/work#card/${card.cardId}`);
  await expectBothComparisons(page.locator('#card-drawer [data-rv-card]'));

  await page.goto(`${server.url}/p/main/inbox`);
  await expectBothComparisons(page.locator(`[data-rv-row="${card.cardId}"]`));
});
