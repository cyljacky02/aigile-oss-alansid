// app 的「活動」：@我、要我回覆、要我同意、輪到我；點一列開那張卡或那則訊息
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/api';
import { keys } from '../../shared/api/keys';
import { useParticipants } from '../../shared/api/queries';
import type { Me } from '../../shared/api/types';
import { AuthBox, type AuthMessage } from '../../shared/auth-reply';
import { L, t } from '../../shared/i18n';
import { useTodo } from '../../shared/todo';
import { toast } from '../../shared/ui/toast';
import type { Notice, NoticesResponse } from '../../shared/todo/types';
import { stripOptions } from '../../features/messages/view-helpers';
import { activities, type Activity, type ActivityKind } from './activity-logic';

const KINDS: Record<ActivityKind, { icon: string; zh: string; en: string }> = {
  mention: { icon: '@', zh: '提到你', en: 'Mention' },
  reply: { icon: '↩', zh: '要你回覆', en: 'Reply needed' },
  agree: { icon: '✓', zh: '要你同意', en: 'Approval needed' },
  turn: { icon: '▶', zh: '輪到你', en: 'Your turn' },
};
const FILTERS: Array<[ActivityKind | '', string, string]> = [
  ['', '全部', 'All'],
  ['mention', '@我', '@me'],
  ['reply', '要我回覆', 'Reply'],
  ['agree', '要我同意', 'Approve'],
  ['turn', '輪到我', 'My turn'],
];

const when = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    : `${d.getMonth() + 1}/${d.getDate()}`;
};

/** 「活動」分頁上的數字：還沒處理的 */
export function useActivities(me: Me) {
  const todo = useTodo(me);
  // 掛在通知的查詢鍵底下：已讀後這份也會重抓
  const done = useQuery({
    queryKey: [...keys.notifications(), 'confirmed'],
    queryFn: () => api<NoticesResponse>('/api/notifications?status=confirmed&limit=30'),
    refetchInterval: 120_000,
  });
  const pending: Notice[] = todo.input.notices;
  const list = activities(todo.items, todo.input.cards, pending, done.data?.items ?? [], me.participantId);
  return { list, ready: todo.ready, projects: todo.projects };
}

/** 在活動頁直接回：選項按鈕和輸入框跟群組裡的同一個 */
function Answer({ me, messageId, onOpenCard }: { me: Me; messageId: string; onOpenCard: () => void }) {
  const people = useParticipants().data ?? [];
  const message = useQuery({
    queryKey: [...keys.messages(), 'one', messageId],
    queryFn: () => api<AuthMessage>(`/api/messages/${encodeURIComponent(messageId)}`),
  });
  const data = message.data;
  if (!data) return <p className="muted small ax-answer">{message.error?.message ?? t('載入中…')}</p>;
  const author = people.find(p => p.participantId === data.author?.participantId);
  return (
    <div className="ax-answer">
      <p className="ax-answer-text">{stripOptions((data.text ?? '').replace(/^\s*\[需確認\]\s*/, ''))}</p>
      <AuthBox
        inbox
        message={data}
        me={{ id: me.participantId, type: me.memberType, name: me.name }}
        author={
          author ?? {
            name: data.author?.name ?? '',
            memberType: data.author?.memberType ?? 'human',
          }
        }
        people={people}
        onOpenCard={onOpenCard}
      />
    </div>
  );
}

export function ActivityScreen({ me, onOpen }: { me: Me; onOpen: (item: Activity) => void }) {
  const { list, ready, projects } = useActivities(me);
  const [filter, setFilter] = useState<ActivityKind | ''>('');
  const [answering, setAnswering] = useState('');
  const client = useQueryClient();
  const readable = list.flatMap(x => (!x.handled && x.noticeId ? [x.noticeId] : []));
  async function readAll() {
    try {
      await api('/api/notifications/ack', { method: 'POST', body: { notificationIds: readable } });
      await client.invalidateQueries({ queryKey: keys.notifications() });
    } catch (err) {
      toast((err as Error).message);
    }
  }
  const count = (kind: ActivityKind | '') =>
    list.filter(x => !x.handled && (!kind || x.kind === kind)).length;
  const shown = list.filter(x => !filter || x.kind === filter);
  return (
    <div className="ax-screen" data-testid="activity">
      <header className="ax-head">
        <h1>{L('活動', 'Activity')}</h1>
        <button
          type="button"
          className="ax-round"
          aria-label={L('提到我的都標已讀', 'Mark mentions as read')}
          title={L('提到我的都標已讀', 'Mark mentions as read')}
          disabled={!readable.length}
          onClick={() => void readAll()}
        >
          ✓
        </button>
      </header>
      <div className="ax-chips" role="group" aria-label={L('篩選', 'Filter')}>
        {FILTERS.map(([kind, zh, en]) => (
          <button
            key={kind || 'all'}
            type="button"
            aria-pressed={filter === kind}
            data-filter={kind || 'all'}
            onClick={() => setFilter(kind)}
          >
            {L(zh, en)}
            {!!kind && !!count(kind) && <span className="badge">{count(kind)}</span>}
          </button>
        ))}
      </div>
      {!ready && <p className="muted ax-empty">{t('載入中…')}</p>}
      {ready && !shown.length && <p className="muted ax-empty">{L('目前沒有事', 'Nothing here')}</p>}
      <ul className="ax-acts">
        {shown.map(x => (
          <li key={x.key}>
            <button
              type="button"
              className={`ax-act ${x.kind}${x.handled ? ' handled' : ''}`}
              onClick={() => onOpen(x)}
            >
              <span className="ax-act-icon" aria-hidden="true">
                {KINDS[x.kind].icon}
              </span>
              <span className="ax-act-main">
                <span>
                  <b>{L(KINDS[x.kind].zh, KINDS[x.kind].en)}</b>：{x.title}
                </span>
                <span className="muted small">
                  {[when(x.at), x.project ? projects.name(x.project) : ''].filter(Boolean).join(' · ')}
                </span>
              </span>
              {!x.handled && <span className="ax-dot" aria-label={L('未處理', 'Open')} />}
            </button>
            {!x.handled && x.kind === 'agree' && x.cardId && (
              <div className="ax-act-do">
                <button type="button" className="btn primary small" onClick={() => onOpen(x)}>
                  {L('看卡片並同意', 'Open card to approve')}
                </button>
              </div>
            )}
            {!x.handled && x.kind === 'reply' && x.messageId && (
              <div className="ax-act-do">
                <button
                  type="button"
                  className="btn small"
                  aria-expanded={answering === x.key}
                  onClick={() => setAnswering(answering === x.key ? '' : x.key)}
                >
                  {answering === x.key ? L('收合', 'Close') : L('回覆…', 'Reply…')}
                </button>
              </div>
            )}
            {answering === x.key && x.messageId && (
              <Answer me={me} messageId={x.messageId} onOpenCard={() => onOpen(x)} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
