// 「活動」把跟我有關的事分成四類
import type { Card } from '../../shared/cards';
import type { Notice, TodoItem } from '../../shared/todo/types';
import { isMyTurn } from '../mobile/logic.ts';

export type ActivityKind = 'mention' | 'reply' | 'agree' | 'turn';

export interface Activity {
  key: string;
  kind: ActivityKind;
  title: string;
  project: string | null;
  cardId?: string;
  messageId?: string;
  at?: string;
  handled?: boolean;
  /** 私訊：點了開跟這隻 AI 的對話 */
  dmFrom?: string;
  /** 看過就能清掉的通知（✓ 全部已讀用） */
  noticeId?: string;
}

const AGREE = new Set<TodoItem['kind']>(['決策', '建議', '驗收', '申請', '審查', '核准']);

/** todo 的 key 裡帶著卡號：c:卡、v:卡、r:卡、f:fa:卡:步驟 */
export function cardOfKey(key: string) {
  const flow = /^f:fa:([^:]+)/.exec(key);
  if (flow) return flow[1];
  return /^[cvr]:(.+)$/.exec(key)?.[1] ?? /^f:([A-Z]{2,8}-\d+|C-\d+)\//.exec(key)?.[1];
}

export function activities(
  todo: TodoItem[],
  cards: Card[],
  pending: Notice[],
  handled: Notice[],
  meId: string,
): Activity[] {
  const out: Activity[] = todo.map(x => {
    const notice = pending.find(n => 'n:' + n.notificationId === x.key);
    return {
      key: x.key,
      kind: AGREE.has(x.kind) ? 'agree' : 'reply',
      title: x.title,
      project: x.p,
      cardId: cardOfKey(x.key),
      messageId: x.mid ?? (notice?.dm ? undefined : notice?.messageId),
      at: notice?.createdAt,
      ...(notice?.dm && !notice.sender.system ? { dmFrom: notice.sender.participantId } : {}),
    };
  });
  const listed = new Set(out.map(x => x.cardId).filter(Boolean));
  for (const c of cards) {
    if (c.status === '已封存' || listed.has(c.cardId) || !isMyTurn(c, meId)) continue;
    const step = c.flow?.stepName ? ` · ${c.flow.stepName}` : '';
    out.push({
      key: 't:' + c.cardId,
      kind: 'turn',
      title: `${c.key || c.cardId} ${c.title}${step}`,
      project: c.project,
      cardId: c.cardId,
      at: c.lastActivityAt || c.updatedAt,
    });
  }
  const messages = new Set(out.map(x => x.messageId).filter(Boolean));
  const mention = (n: Notice, done: boolean) => {
    if (n.dm || !n.reasons.includes('mention') || messages.has(n.messageId)) return;
    messages.add(n.messageId);
    out.push({
      key: 'm:' + n.notificationId,
      kind: 'mention',
      title: `${n.sender.name || ''}：${(n.preview ?? '').replace(/\s+/g, ' ').slice(0, 80)}`,
      project: n.project ?? null,
      messageId: n.messageId,
      at: n.createdAt,
      handled: done,
      ...(done ? {} : { noticeId: n.notificationId }),
    });
  };
  pending.forEach(n => mention(n, false));
  handled.forEach(n => mention(n, true));
  // 沒處理的在上、各自新的在前
  return out.sort(
    (a, b) => Number(!!a.handled) - Number(!!b.handled) || (b.at ?? '').localeCompare(a.at ?? ''),
  );
}
