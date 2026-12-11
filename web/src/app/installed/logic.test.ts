import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FlowCondition, FlowStep } from '../../features/card/types';
import type { Notice, TodoItem } from '../../shared/todo/types';
import { activities, cardOfKey } from './activity-logic.ts';
import { askOf } from './card-logic.ts';

const step = (extra: Partial<FlowStep>): FlowStep => ({
  stepId: 's1',
  name: '部署',
  status: 'ready',
  ...extra,
});

test('card bar: protected approval, plain approval, choice, or waiting', () => {
  const protect: FlowCondition = {
    id: 'p',
    type: 'protect',
    state: 'waiting',
    canDecide: true,
    sha: 'abc',
    choices: [{ ownerId: 'me' }],
  };
  assert.equal(askOf([step({ conditions: [protect] })], 'me')?.type, 'protect');
  assert.equal(
    askOf([step({ conditions: [{ id: 'a', type: 'approve', state: 'waiting', canDecide: true }] })], 'me')
      ?.type,
    'approve',
  );
  assert.equal(
    askOf([step({ decision: { open: true, canChoose: true, options: [{ label: 'A' }] } })], 'me')?.type,
    'choose',
  );
  // 輪到別人
  assert.equal(askOf([step({ doer: { participantId: 'x', name: 'x' }, canMark: true })], 'me'), null);
  // 做完的步驟不再問
  assert.equal(askOf([step({ status: 'done', conditions: [protect] })], 'me'), null);
});

test('activity: card id comes out of the todo key', () => {
  assert.equal(cardOfKey('v:PLAT-9'), 'PLAT-9');
  assert.equal(cardOfKey('f:fa:PLAT-9:deploy'), 'PLAT-9');
  assert.equal(cardOfKey('n:123'), undefined);
});

test('activity: handled mentions sink, direct messages keep their sender', () => {
  const todo: TodoItem[] = [{ p: 'main', kind: '私訊', title: 'AI 回你了', key: 'n:d1' }];
  const notice = (id: string, extra: Partial<Notice>): Notice => ({
    notificationId: id,
    messageId: 'm' + id,
    createdAt: '2026-01-01T00:00:00Z',
    sender: { participantId: 'ai1', name: 'AI' },
    reasons: [],
    ...extra,
  });
  const list = activities(
    todo,
    [],
    [notice('d1', { dm: true })],
    [notice('old', { reasons: ['mention'], createdAt: '2026-02-01T00:00:00Z' })],
    'me',
  );
  assert.deepEqual(
    list.map(x => [x.kind, !!x.handled, x.dmFrom]),
    [
      ['reply', false, 'ai1'],
      ['mention', true, undefined],
    ],
  );
});
