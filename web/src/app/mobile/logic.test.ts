import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Card } from '../../shared/cards';
import { groupMine, idleFor } from './logic.ts';

const person = (participantId: string) => ({ participantId, name: participantId });
const card = (cardId: string, extra: Partial<Card>): Card => ({
  cardId,
  project: 'p',
  title: cardId,
  type: '工作',
  status: '進行中',
  version: 1,
  updatedAt: '2026-01-02T00:00:00.000Z',
  ...extra,
});

test('跟我有關分三組，不相干的不列', () => {
  const g = groupMine(
    [
      card('turn', { owner: person('me'), flow: { waits: [person('me')] } }),
      card('owned', { owner: person('me') }),
      card('byAi', { owner: person('ai') }),
      card('created', { owner: person('other'), createdBy: person('me') }),
      card('none', { owner: person('other') }),
    ],
    'me',
    new Set(['ai']),
  );
  assert.deepEqual(
    g.turn.map(c => c.cardId),
    ['turn'],
  );
  assert.deepEqual(
    g.owned.map(c => c.cardId),
    ['owned'],
  );
  assert.deepEqual(g.waiting.map(c => c.cardId).sort(), ['byAi', 'created']);
});

test('最久沒動的排前面', () => {
  const g = groupMine(
    [
      card('new', { owner: person('me'), updatedAt: '2026-01-03T00:00:00.000Z' }),
      card('old', { owner: person('me'), updatedAt: '2026-01-01T00:00:00.000Z' }),
    ],
    'me',
    new Set(),
  );
  assert.deepEqual(
    g.owned.map(c => c.cardId),
    ['old', 'new'],
  );
});

test('多久沒動', () => {
  const now = Date.parse('2026-01-05T00:00:00.000Z');
  assert.equal(idleFor(card('a', {}), now).zh, '3 天');
  assert.equal(idleFor(card('a', { updatedAt: '2026-01-04T22:00:00.000Z' }), now).zh, '2 小時');
});
