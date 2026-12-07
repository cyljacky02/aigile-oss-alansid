import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildNewCardBody,
  canVerifyDone,
  cardDisplayStatus,
  evalTemplateChecks,
  groupFlowColumns,
  isCardView,
  plainName,
} from './logic.ts';
import type { FlowStep } from './types.ts';

test('cardDisplayStatus 與 plainName 符合舊版顯示規則', () => {
  assert.equal(plainName('🐛 Bug 回報'), 'Bug 回報');
  assert.equal(cardDisplayStatus({ type: '人類紀錄', status: '進行中' }), '收集中');
  assert.equal(cardDisplayStatus({ type: '人類紀錄', status: '已完成' }), '已整理');
  assert.equal(cardDisplayStatus({ type: '工作', status: '已完成' }), '等確認');
  assert.equal(cardDisplayStatus({ type: '決策', status: '已完成' }), '已完成');
});

test('canVerifyDone 僅允許非完成者本人的人類驗收', () => {
  const card = { status: '已完成', done: { by: { participantId: 'p_ai', name: 'AI' } } };
  assert.equal(canVerifyDone(card, 'p_human', 'human'), true);
  assert.equal(canVerifyDone(card, 'p_ai', 'human'), false);
  assert.equal(canVerifyDone(card, 'p_human', 'ai'), false);
});

test('groupFlowColumns 將同前置依賴步驟排為平行同欄', () => {
  const steps: FlowStep[] = [
    { stepId: 's1', name: '開發', status: 'done' },
    { stepId: 's2', name: '審查', status: 'ready', dependsOn: ['s1'] },
    { stepId: 's3', name: '測試', status: 'ready', dependsOn: ['s1'] },
    { stepId: 's4', name: '上線', status: 'pending', dependsOn: ['s2', 's3'] },
  ];
  const cols = groupFlowColumns(steps);
  assert.equal(cols.length, 3);
  assert.deepEqual(
    cols[1].map(s => s.stepId),
    ['s2', 's3'],
  );
});

test('evalTemplateChecks 檢查標題前綴後長度與未填段落', () => {
  const tpl = {
    id: 't1',
    name: 'Bug',
    titlePrefix: '[Bug] ',
    reason: '重現步驟：請寫步驟\n影響範圍：',
    criteria: '驗證方式：',
  };
  const fails = evalTemplateChecks(tpl, {
    title: '[Bug] 短',
    reason: '重現步驟：請寫步驟\n影響範圍：登入頁',
    criteria: '驗證方式：',
  });
  assert.deepEqual(
    fails.map(f => [f.field, f.section]),
    [
      ['title', '標題'],
      ['reason', '重現步驟'],
      ['criteria', '驗證方式'],
    ],
  );
});

test('buildNewCardBody 正確處理決策卡、人類紀錄與 _manual_ 流程', () => {
  const base = {
    title: '測試標題',
    project: '平台',
    type: '決策',
    ownerId: '',
    status: '待處理',
    reason: '原因',
    next: '',
    criteria: '',
    waitForId: 'p1',
    flowId: '_manual_',
    question: '',
    recommendation: '方案 A',
    options: '方案 A\n方案 B',
    impact: 'PG',
    deciderId: 'p_human',
    afterNext: '開工',
    requestId: 'req_1',
  };
  const body = buildNewCardBody(base);
  assert.equal(body.question, '測試標題');
  assert.deepEqual(body.options, ['方案 A', '方案 B']);
  assert.equal(body.waitForId, undefined);
  assert.equal(body.flowId, null);
});

test('isCardView：只有整張卡才寫進快取，回覆審查、加關聯這類部分回應不算', () => {
  assert.equal(isCardView({ cardId: 'MAIN-1', version: 3, status: '進行中', title: 't' }), true);
  assert.equal(isCardView({ cardId: 'MAIN-1', result: 'pass', state: 'passed', messageId: 'm1' }), false);
  assert.equal(isCardView({ cardId: 'MAIN-1', links: { blockedBy: [], blocks: [], related: [] } }), false);
  assert.equal(isCardView(null), false);
  assert.equal(isCardView({ ok: true }), false);
});
