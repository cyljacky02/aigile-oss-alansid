// 卡片流程區的按鈕要打伺服器真的有、欄位也對的 API（跟舊版 public/app.js 一樣）
// 曾經：改派送 participantId（伺服器讀 to、要 reason）、暫停沒帶 paused、繼續打不存在的 flow-resume、
// 改需求打不存在的 flow-revise、提問打不存在的 steps/:id/ask、檢查項目的通過／退回打 decide（要打 judge）
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, type Page, type Response } from '@playwright/test';
import { call, openApp, requestId, setup, sql } from './board-helpers';
import { react, test, type Server } from './server';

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

test('card flow api: 改派寫原因，送 to／reason，換人做', async ({ page, server }) => {
  const s = await setup(server);
  const other = (await call(server, s.token, '/api/my-ais', 'POST', {
    projects: [PROJECT],
    roleKey: 'PG',
    role: 'PG',
    name: '程式助手二號',
    duties: 'x',
    style: 'x',
    autonomy: 'x',
    mustConfirm: 'x',
    handoff: 'x',
  })) as { participantId: string };
  await useFlow(server, s, [step('dev', '開發', s, { assignee: { kind: 'role', id: 'PG' } })]);
  const { cardId } = await newCard(server, s, '改派測試');
  const path = `/api/cards/${cardId}`;
  const before = await call(server, s.token, path);
  const doer = before.workflow.steps.find((x: { stepId: string }) => x.stepId === 'dev').doer;
  const target = doer?.participantId === other.participantId ? s.aiId : other.participantId;

  await openApp(page, server, `/p/main/work#card/${encodeURIComponent(cardId)}`);
  const box = page.locator('[data-flow-stepbox="dev"]');
  await box.getByRole('button', { name: '改派' }).click();
  const dialog = page.getByRole('dialog', { name: /改派負責人/ });
  await dialog.locator(`input[type=radio][value="${target}"]`).check();
  await dialog.locator('textarea').fill('原本那位請假');
  const res = posted(page, u => u.endsWith('/steps/dev/assign'));
  await dialog.locator('button[type=submit]').click();
  expect(await okBody(await res)).toEqual({ to: target, reason: '原本那位請假' });
  await expect(dialog).toHaveCount(0);
  const after = await call(server, s.token, path);
  const now = after.workflow.steps.find((x: { stepId: string }) => x.stepId === 'dev').doer;
  expect(now).toMatchObject({ participantId: target, how: 'reassign', reason: '原本那位請假' });
});

test('card flow api: 暫停帶 paused:true、繼續帶 paused:false', async ({ page, server }) => {
  const s = await setup(server);
  await useFlow(server, s, [step('dev', '開發', s)]);
  const { cardId } = await newCard(server, s, '暫停測試');
  const path = `/api/cards/${cardId}`;

  await openApp(page, server, `/p/main/work#card/${encodeURIComponent(cardId)}`);
  const flow = page.getByTestId('card-flow-section');
  await flow.getByRole('button', { name: '暫停', exact: true }).click();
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
    const db = new DatabaseSync(path.join(server.dataDir, 'switch.db'));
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

test('card flow api: 步驟沒有「提問」（伺服器沒有 POST steps/:id/ask）', async ({ page, server }) => {
  const s = await setup(server);
  await useFlow(server, s, [step('dev', '開發', s)]);
  const { cardId } = await newCard(server, s, '提問測試');
  const asks: string[] = [];
  page.on('request', req => {
    if (req.method() === 'POST' && /\/steps\/[^/]+\/ask$/.test(req.url())) asks.push(req.url());
  });
  await openApp(page, server, `/p/main/work#card/${encodeURIComponent(cardId)}`);
  const box = page.locator('[data-flow-stepbox="dev"]');
  await expect(box.getByRole('button', { name: '標完成' })).toBeVisible();
  await expect(box.getByRole('button', { name: '提問' })).toHaveCount(0);
  expect(asks).toEqual([]);
});

for (const result of ['pass', 'fail'] as const) {
  test(`card flow api: 檢查項目${result === 'pass' ? '通過' : '退回'}打 judge`, async ({ page, server }) => {
    const s = await setup(server);
    const judge = {
      id: 'chk',
      type: 'judge',
      text: '畫面有幣別欄',
      judge: { mode: 'human', human: [{ kind: 'person', id: s.meId }] },
    };
    await useFlow(server, s, [
      step('dev', '開發', s),
      step('qa', '驗收', s, { dependsOn: ['dev'], conditions: { before: [], pass: [judge] } }),
    ]);
    const { cardId } = await newCard(server, s, '檢查項目測試');
    const path = `/api/cards/${cardId}`;
    await call(server, s.ai, path + '/steps', 'POST', { stepId: 'dev', status: 'done' });
    await call(server, s.ai, path + '/steps', 'POST', { stepId: 'qa', status: 'done' });
    const ready = await call(server, s.token, path);
    const cond = () =>
      ready.workflow.steps
        .find((x: { stepId: string }) => x.stepId === 'qa')
        .conditions.find((c: { id: string }) => c.id === 'chk');
    expect(cond().canJudge).toBe(true);

    await openApp(page, server, `/p/main/work#card/${encodeURIComponent(cardId)}`);
    const box = page.locator('[data-flow-stepbox="qa"]');
    const res = posted(page, u => u.includes(path + '/steps/qa/'));
    if (result === 'pass') {
      await box.getByRole('button', { name: '通過', exact: true }).click();
    } else {
      await box.getByRole('button', { name: /^退回/ }).click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('textarea').fill('少了 USD');
      await dialog.locator('button[type=submit]').click();
    }
    const r = await res;
    expect(r.url()).toMatch(/\/steps\/qa\/judge$/);
    expect(await okBody(r)).toEqual({
      conditionId: 'chk',
      result,
      ...(result === 'fail' ? { reason: '少了 USD' } : {}),
    });
    const after = await call(server, s.token, path);
    const qa = after.workflow.steps.find((x: { stepId: string }) => x.stepId === 'qa');
    if (result === 'pass') {
      expect(qa.conditions.find((c: { id: string }) => c.id === 'chk').state).toBe('passed');
    } else {
      // 不符合照這一步的退回走：退回後這一步重來，log 留原因
      expect(after.log.some((e: { text: string }) => /檢查項目.*不符合.*少了 USD/.test(e.text))).toBe(true);
    }
  });
}

test('card flow api: 沒有別的 AI 可判，負責人寫原因代勾通過', async ({ page, server }) => {
  const s = await setup(server);
  // 只有做的 AI 能判，做的不能判自己做的 → noJudge，由專案負責人代勾（伺服器要原因）
  const judge = {
    id: 'chk',
    type: 'judge',
    text: '有寫測試',
    judge: { mode: 'ai', ai: [{ kind: 'person', id: s.aiId }] },
  };
  await useFlow(server, s, [step('dev', '開發', s, { conditions: { before: [], pass: [judge] } })]);
  const { cardId } = await newCard(server, s, '代勾測試');
  const path = `/api/cards/${cardId}`;
  await call(server, s.ai, path + '/steps', 'POST', { stepId: 'dev', status: 'done' });
  const ready = await call(server, s.token, path);
  const chk = ready.workflow.steps[0].conditions.find((c: { id: string }) => c.id === 'chk');
  expect(chk).toMatchObject({ state: 'noJudge', canJudge: true });

  await openApp(page, server, `/p/main/work#card/${encodeURIComponent(cardId)}`);
  await page.locator('[data-flow-stepbox="dev"]').getByRole('button', { name: '算通過…' }).click();
  const dialog = page.getByRole('dialog', { name: /算通過/ });
  await dialog.locator('textarea').fill('我看過測試');
  const res = posted(page, u => u.endsWith(path + '/steps/dev/judge'));
  await dialog.locator('button[type=submit]').click();
  expect(await okBody(await res)).toEqual({ conditionId: 'chk', result: 'pass', reason: '我看過測試' });
  const after = await call(server, s.token, path);
  expect(after.workflow.steps[0].conditions.find((c: { id: string }) => c.id === 'chk').state).toBe('passed');
});
