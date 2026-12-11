// 卡片流程區的按鈕要打伺服器真的有、欄位也對的 API
// 曾經：暫停沒帶 paused（400）、繼續打不存在的 flow-resume、改需求打不存在的 flow-revise（404）
import { expect, type Page, type Response } from '@playwright/test';
import { call, openApp, requestId, setup, sql } from './board-helpers';
import { openDb, react, test, type Server } from './server';

const PROJECT = '預設專案';
const P = encodeURIComponent(PROJECT);

type Setup = Awaited<ReturnType<typeof setup>>;

function step(id: string, name: string, s: Setup, extra: Record<string, unknown> = {}) {
  return {
    id,
    name,
    dependsOn: [],
    action: 'custom',
    scope: 'card',
    version: 2,
    completion: 'manual',
    skipWhen: 'never',
    when: 'always',
    assignee: { kind: 'person', id: s.aiId },
    approval: { required: false, count: 1, allowAuthor: true, eligibleIds: [] },
    conditions: { before: [], pass: [] },
    ...extra,
  };
}

async function useFlow(server: Server, s: Setup, steps: unknown[]) {
  const { revision } = await call(server, s.token, `/api/projects/${P}/workflow`);
  await call(server, s.token, `/api/projects/${P}/workflow`, 'PUT', {
    mode: 'configured',
    baseRevision: revision,
    repositories: [],
    flows: [{ id: 'f1', name: '交付', cardTypes: [], isDefault: true, emergency: false, steps }],
  });
  await call(server, s.token, `/api/projects/${P}/flow-v2`, 'PUT', { on: true });
}

async function newCard(server: Server, s: Setup, title: string, status = '進行中') {
  return (await call(server, s.ai, '/api/cards', 'POST', {
    project: PROJECT,
    title,
    requestId: requestId(),
    ownerId: s.aiId,
    status,
  })) as { cardId: string };
}

const posted = (page: Page, test: (url: string) => boolean) =>
  page.waitForResponse(r => r.request().method() === 'POST' && test(r.url()));

async function okBody(res: Response) {
  expect(res.status(), `${res.url()} ${await res.text()}`).toBe(200);
  return JSON.parse(res.request().postData() || '{}');
}

test.skip(!react, 'React 卡片流程區');

test('card flow api: 暫停帶 paused:true、繼續帶 paused:false', async ({ page, server }) => {
  const s = await setup(server);
  await useFlow(server, s, [step('dev', '開發', s)]);
  const { cardId } = await newCard(server, s, '暫停測試');
  const path = `/api/cards/${cardId}`;

  await openApp(page, server, `/p/main/work#card/${encodeURIComponent(cardId)}`);
  const flow = page.getByTestId('card-flow-section');
  await flow.locator('[data-act="flow-head-more"]').click();
  await page.locator('[data-act="flow-pause-open"]').click();
  const dialog = page.getByRole('dialog', { name: '暫停這張卡' });
  await dialog.locator('textarea').fill('等客戶回覆');
  const pause = posted(page, u => u.endsWith(path + '/flow-pause'));
  await dialog.locator('button[type=submit]').click();
  expect(await okBody(await pause)).toEqual({ paused: true, reason: '等客戶回覆' });
  await expect(flow.locator('[data-flow-paused]')).toContainText('等客戶回覆');
  expect((await call(server, s.token, path)).workflow.flowV2.paused).toMatchObject({ reason: '等客戶回覆' });

  const resume = posted(page, u => u.includes(path + '/flow-'));
  await flow.locator('[data-flow-paused]').getByRole('button', { name: '繼續' }).click();
  const r = await resume;
  expect(r.url()).toMatch(/\/flow-pause$/);
  expect(await okBody(r)).toEqual({ paused: false });
  await expect(flow.locator('[data-flow-paused]')).toHaveCount(0);
  expect((await call(server, s.token, path)).workflow.flowV2.paused ?? null).toBeNull();
});

test('card flow api: 上游改版打 revise，下一段選怎麼處理打 revise-choice', async ({ page, server }) => {
  const s = await setup(server);
  await useFlow(server, s, [step('dev', '開發', s), step('ship', '上線', s, { dependsOn: ['dev'] })]);
  const src = await newCard(server, s, '上一段');
  const down = await newCard(server, s, '下一段');
  // 下一段做到一半（開發已標完成），改版才會擋住要人選
  await call(server, s.ai, `/api/cards/${down.cardId}/steps`, 'POST', { stepId: 'dev', status: 'done' });
  // 伺服器已不再開新的階段連結，只保留舊資料的改版；直接寫一組舊連結
  const at = new Date().toISOString();
  const link = (seq: number, value: unknown) =>
    sql(
      server,
      'INSERT INTO card_step_events (card_seq, step_id, condition_id, ev, round, value, reason, by_id, at) VALUES (?,?,?,?,?,?,?,?,?)',
      seq,
      '_stage',
      null,
      'stage',
      null,
      JSON.stringify(value),
      null,
      s.meId,
      at,
    );
  const cardSeq = (id: string) => {
    const db = openDb(server);
    try {
      const row = db
        .prepare('SELECT seq FROM cards WHERE project = ? AND proj_no = ?')
        .get(PROJECT, Number(id.split('-').at(-1))) as { seq: number };
      return row.seq;
    } finally {
      db.close();
    }
  };
  const srcSeq = cardSeq(src.cardId);
  const downSeq = cardSeq(down.cardId);
  link(srcSeq, { to: downSeq, flow: '交付' });
  link(downSeq, { from: srcSeq, flow: '交付' });
  const srcCard = await call(server, s.token, `/api/cards/${src.cardId}`);
  expect(srcCard.workflow.stage?.to?.canRevise).toBe(true);

  await openApp(page, server, `/p/main/work#card/${encodeURIComponent(src.cardId)}`);
  const flow = page.getByTestId('card-flow-section');
  await flow.getByRole('button', { name: '上游改版…' }).click();
  let dialog = page.getByRole('dialog', { name: '上游改版' });
  await dialog.getByLabel(/內容有改/).check();
  await dialog.locator('textarea').fill('報價改成含稅');
  const revise = posted(page, u => u.includes(`/api/cards/${src.cardId}/`) && /revise/.test(u));
  await dialog.locator('button[type=submit]').click();
  const r = await revise;
  expect(r.url()).toMatch(/\/revise$/);
  expect(await okBody(r)).toEqual({ kind: 'content', note: '報價改成含稅' });
  await expect(dialog).toHaveCount(0);
  const pending = await call(server, s.token, `/api/cards/${down.cardId}`);
  expect(pending.workflow.stage.revision).toMatchObject({
    pending: true,
    note: '報價改成含稅',
    canChoose: true,
  });

  await page.goto(`${server.url}/p/main/work#card/${encodeURIComponent(down.cardId)}`);
  await flow.getByRole('button', { name: '選怎麼處理…' }).click();
  dialog = page.getByRole('dialog', { name: '上游改版了，怎麼處理' });
  await dialog.getByLabel(/繼續（照舊版）/).check();
  await dialog.locator('textarea').fill('含稅不影響這一段');
  const choose = posted(page, u => u.endsWith(`/api/cards/${down.cardId}/revise-choice`));
  await dialog.locator('button[type=submit]').click();
  expect(await okBody(await choose)).toEqual({ choice: 'continue', reason: '含稅不影響這一段' });
  const chosen = await call(server, s.token, `/api/cards/${down.cardId}`);
  expect(chosen.workflow.stage.revision.pending).toBe(false);
});

test('card flow api: 步驟框的審查「通過」帶送審的 version 與 roundId', async ({ page, server }) => {
  const s = await setup(server);
  await useFlow(server, s, [
    step('dev', '開發', s, { review: { who: 'members', members: [s.meId], need: 1 } }),
  ]);
  const card = await newCard(server, s, '步驟審查卡');
  // 做的人標完成，這一步進入審查
  await call(server, s.ai, `/api/cards/${card.cardId}/steps`, 'POST', { stepId: 'dev', status: 'done' });
  const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
  await call(server, s.ai, `/api/cards/${card.cardId}/review-request`, 'POST', {
    version: SHA,
    note: '開發完成，請審查',
    isCode: true,
    reviewerId: s.meId,
  });
  const before = await call(server, s.token, `/api/cards/${card.cardId}`);
  expect(before.review.state).toBe('waiting');

  await openApp(page, server, `/p/${P}/work#card/${encodeURIComponent(card.cardId)}`);
  const pass = page.locator('#card-drawer .flow-rv-acts').getByRole('button', { name: '通過', exact: true });
  const sent = posted(page, url => url.endsWith(`/api/cards/${card.cardId}/review`));
  await pass.click();
  expect(await okBody(await sent)).toMatchObject({
    version: SHA,
    roundId: before.review.roundId,
    result: 'pass',
  });
  const after = await call(server, s.token, `/api/cards/${card.cardId}`);
  expect(after.review.state).toBe('passed');
});
