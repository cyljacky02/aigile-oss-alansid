// 手機「卡片」分頁怎麼分組與排序
import type { Card } from '../../shared/cards';

export interface MineGroups {
  turn: Card[]; // 輪到我
  owned: Card[]; // 我負責的
  waiting: Card[]; // 在等別人
}

const lastMove = (c: Card) => c.lastActivityAt || c.updatedAt;
// 各組都是最久沒動的在上面
const byIdle = (a: Card, b: Card) => lastMove(a).localeCompare(lastMove(b));

export const isMyTurn = (c: Card, me: string) =>
  !!c.flow?.waits?.some(p => p.participantId === me) ||
  c.waitFor?.participantId === me ||
  (c.status === '待確認' && c.decision?.decider?.participantId === me && !c.decision.result);

/** 跟我有關＝輪到我、我負責、或我開的／我的 AI 在做而正在等別人 */
export function groupMine(cards: Card[], me: string, myAis: ReadonlySet<string>): MineGroups {
  const out: MineGroups = { turn: [], owned: [], waiting: [] };
  for (const c of cards) {
    if (isMyTurn(c, me)) out.turn.push(c);
    else if (c.owner?.participantId === me) out.owned.push(c);
    else if (c.createdBy?.participantId === me || myAis.has(c.owner?.participantId ?? ''))
      out.waiting.push(c);
  }
  out.turn.sort(byIdle);
  out.owned.sort(byIdle);
  out.waiting.sort(byIdle);
  return out;
}

export function idleFor(c: Card, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(lastMove(c))) / 60_000));
  if (minutes < 60) return { minutes, zh: `${minutes} 分鐘`, en: `${minutes} min` };
  if (minutes < 1440) {
    const h = Math.floor(minutes / 60);
    return { minutes, zh: `${h} 小時`, en: `${h} h` };
  }
  const d = Math.floor(minutes / 1440);
  return { minutes, zh: `${d} 天`, en: `${d} d` };
}
