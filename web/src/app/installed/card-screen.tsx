// app 的卡片詳情：上面「現在要做什麼」、中間流程時間軸、同意／選答案／留言固定在底部
import { useState, type FormEvent } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { CardDrawer } from '../../features/card';
import { CardFlowQa } from '../../features/card/components/card-flow-qa';
import { useCardAction, useCardDetail, usePostMessage } from '../../features/card/queries';
import type { CardDetail, FlowStep } from '../../features/card/types';
import { api } from '../../shared/api/api';
import { keys } from '../../shared/api/keys';
import type { Card } from '../../shared/cards';
import { useParticipants, useProjects } from '../../shared/api/queries';
import type { Me } from '../../shared/api/types';
import { L, t } from '../../shared/i18n';
import { decidingMe, verifyingMe } from '../../shared/todo';
import { Avatar } from '../../shared/ui/avatar';
import { toast } from '../../shared/ui/toast';
import { askOf, currentStep, visibleSteps, type Ask } from './card-logic';

const doerName = (step: FlowStep) =>
  typeof step.doer === 'object' ? step.doer?.name : (step.doer ?? undefined);

const when = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${d.getMonth() + 1}/${d.getDate()} ${time}`;
};

function nowText(card: CardDetail, ask: Ask, step: FlowStep | undefined) {
  if (ask?.type === 'approve')
    return L(
      `看過沒問題就按「同意」，要改就按「退回」寫原因。${ask.what ?? ''}`,
      `Agree if it looks right, or send it back with a reason. ${ask.what ?? ''}`,
    );
  if (ask?.type === 'protect')
    return ask.sha
      ? L(
          `「${ask.step.name}」等你同意。看過沒問題就按同意，要改就退回。`,
          `“${ask.step.name}” needs your approval.`,
        )
      : L(`「${ask.step.name}」要你同意，但還沒交版本。`, `“${ask.step.name}” has no version yet.`);
  if (ask?.type === 'judge')
    return L(`請檢查：${ask.what ?? ask.step.name}`, `Please check: ${ask.what ?? ask.step.name}`);
  if (ask?.type === 'choose') return ask.step.decision?.question || L('選一個答案。', 'Pick an answer.');
  if (ask?.type === 'qa') return L('看一下內容，確認或回覆。', 'Read it, then confirm or answer.');
  if (ask?.type === 'verify')
    return L(
      '做完了，等你驗收。沒問題按「驗收通過」，要改按「退回」。',
      'Done and waiting for your check. Accept it, or send it back.',
    );
  if (ask?.type === 'decide') return ask.question || L('這張等你拍板。', 'This one needs your decision.');
  if (ask?.type === 'other') return L(`輪到你做「${ask.step.name}」。`, `Your turn: ${ask.step.name}.`);
  if (card.status === '已完成') return L('這張卡做完了。', 'This card is done.');
  if (!step) return card.next || L('目前沒有要你做的事。', 'Nothing needs you right now.');
  const who = doerName(step) ?? card.waitFor?.name ?? card.owner?.name ?? '';
  return L(`在等 ${who}：${step.name}`, `Waiting on ${who}: ${step.name}`);
}

function Timeline({ steps, current }: { steps: FlowStep[]; current?: string }) {
  return (
    <ol className="ax-line">
      {steps.map((s, i) => {
        const state = s.status === 'done' ? 'done' : s.stepId === current ? 'now' : 'todo';
        return (
          <li key={s.stepId} className={state} aria-current={state === 'now' ? 'step' : undefined}>
            <span className="ax-line-mark" aria-hidden="true">
              {state === 'done' ? '✓' : state === 'now' ? i + 1 : ''}
            </span>
            <span>
              <span className="ax-line-name">{s.name}</span>
              <span className="muted small">
                {[doerName(s) ?? s.by?.name, state === 'done' ? when(s.at) : ''].filter(Boolean).join(' · ')}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** 卡上最近幾則留言 */
function Comments({ ids }: { ids: string[] }) {
  const list = useQueries({
    queries: ids.slice(-3).map(id => ({
      queryKey: ['app-card-message', id],
      queryFn: () =>
        api<{ text: string; createdAt: string; author?: { name: string } }>(
          `/api/messages/${encodeURIComponent(id)}`,
        ),
      staleTime: 60_000,
    })),
  });
  return (
    <ul className="ax-comments">
      {list.map(
        (q, i) =>
          q.data && (
            <li key={ids.slice(-3)[i]}>
              <span className="muted small">
                <b>{q.data.author?.name}</b> {when(q.data.createdAt)}
              </span>
              <span className="ax-bubble">{q.data.text}</span>
            </li>
          ),
      )}
    </ul>
  );
}

function CommentBar({ card }: { card: CardDetail }) {
  const post = usePostMessage();
  const [text, setText] = useState('');
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    post.mutate(
      { requestId: crypto.randomUUID(), project: card.project, cardId: card.cardId, text: text.trim() },
      {
        onSuccess: () => {
          setText('');
          toast(L('已留言', 'Comment sent'));
        },
        onError: err => toast((err as Error).message),
      },
    );
  };
  return (
    <form className="ax-comment" onSubmit={send}>
      <input
        value={text}
        onChange={e => setText(e.target.value)}
        placeholder={L('在這張卡留言', 'Comment on this card')}
        aria-label={L('在這張卡留言', 'Comment on this card')}
        maxLength={4000}
      />
      <button type="submit" className="ax-send" disabled={post.isPending || !text.trim()}>
        {L('送出', 'Send')}
      </button>
    </form>
  );
}

function VerifyBar({ card }: { card: CardDetail }) {
  const client = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await work();
      toast(done);
      setRejecting(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.cardDetail(card.cardId) }),
        client.invalidateQueries({ queryKey: keys.cards() }),
      ]);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const url = `/api/cards/${encodeURIComponent(card.cardId)}`;
  return (
    <div className="ax-bar">
      {rejecting && (
        <textarea
          rows={2}
          maxLength={500}
          value={reason}
          onChange={e => setReason(e.target.value)}
          placeholder={L('原因（會留在卡片紀錄）', 'Reason (kept in the card log)')}
          aria-label={L('原因', 'Reason')}
        />
      )}
      <div className="ax-bar-buttons">
        <button type="button" className="btn danger-outline" onClick={() => setRejecting(!rejecting)}>
          {rejecting ? t('取消') : L('退回…', 'Send back…')}
        </button>
        {rejecting ? (
          <button
            type="button"
            className="btn primary"
            disabled={busy || !reason.trim()}
            onClick={() =>
              void send(
                () =>
                  api(`${url}/reject`, {
                    method: 'POST',
                    body: { reason: reason.trim(), version: card.version },
                  }),
                t('已退回'),
              )
            }
          >
            {L('確定退回', 'Send back')}
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            data-act="app-accept"
            disabled={busy}
            onClick={() =>
              void send(
                () => api(url, { method: 'PATCH', body: { status: '已完成', version: card.version } }),
                L('驗收通過', 'Accepted'),
              )
            }
          >
            {L('驗收通過', 'Accept')}
          </button>
        )}
      </div>
    </div>
  );
}

function ActionBar({ card, ask, onMore }: { card: CardDetail; ask: Ask; onMore: () => void }) {
  const action = useCardAction();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState('');
  if (!ask) return <CommentBar card={card} />;
  if (ask.type === 'verify') return <VerifyBar card={card} />;
  if (ask.type === 'decide')
    return (
      <div className="ax-bar">
        <button type="button" className="btn primary" onClick={onMore}>
          {L('看選項並決定', 'See options and decide')}
        </button>
      </div>
    );

  const stepId = ask.step.stepId;
  const run = (path: string, body: Record<string, unknown>, done: string) =>
    action.mutate(
      { cardId: card.cardId, path: `steps/${encodeURIComponent(stepId)}/${path}`, body },
      {
        onSuccess: () => {
          toast(done);
          setRejecting(false);
          setReason('');
        },
      },
    );

  if (ask.type === 'protect')
    return (
      <div className="ax-bar">
        <span className="muted small">
          {ask.sha ? L(`版本 ${ask.sha.slice(0, 7)} · `, `Version ${ask.sha.slice(0, 7)} · `) : ''}
          {L('你是同意人', 'You are an approver')}
        </span>
        {rejecting && (
          <textarea
            rows={2}
            maxLength={500}
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder={L('原因（會留在卡片紀錄）', 'Reason (kept in the card log)')}
            aria-label={L('原因', 'Reason')}
          />
        )}
        <div className="ax-bar-buttons">
          <button type="button" className="btn danger-outline" onClick={() => setRejecting(!rejecting)}>
            {rejecting ? t('取消') : L('退回…', 'Send back…')}
          </button>
          {rejecting ? (
            <button
              type="button"
              className="btn primary"
              disabled={action.isPending || !reason.trim()}
              onClick={() => run('protect', { choice: 'back', reason: reason.trim() }, t('已退回'))}
            >
              {L('確定退回', 'Send back')}
            </button>
          ) : (
            <button
              type="button"
              className="btn primary"
              data-act="app-agree"
              disabled={action.isPending || !ask.sha}
              onClick={() => run('protect', { choice: 'approve', sha: ask.sha }, t('記下了'))}
            >
              {L(`同意${ask.step.name}`, `Approve ${ask.step.name}`)}
            </button>
          )}
        </div>
      </div>
    );

  if (ask.type === 'approve' || ask.type === 'judge') {
    const judge = ask.type === 'judge';
    const answer = (pass: boolean, why?: string) =>
      run(
        judge ? 'judge' : 'decide',
        {
          conditionId: ask.conditionId,
          result: judge ? (pass ? 'pass' : 'fail') : pass ? 'approve' : 'reject',
          ...(why ? { reason: why } : {}),
        },
        pass ? t('記下了') : t('已退回'),
      );
    const needReason = rejecting || (judge && ask.needReason);
    return (
      <div className="ax-bar">
        <span className="muted small">{ask.step.name}</span>
        {needReason && (
          <textarea
            rows={2}
            maxLength={500}
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder={L('原因（會留在卡片紀錄）', 'Reason (kept in the card log)')}
            aria-label={L('原因', 'Reason')}
          />
        )}
        <div className="ax-bar-buttons">
          {rejecting ? (
            <>
              <button type="button" className="btn" onClick={() => setRejecting(false)}>
                {t('取消')}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={action.isPending || !reason.trim()}
                onClick={() => answer(false, reason.trim())}
              >
                {L('確定退回', 'Send back')}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn danger-outline" onClick={() => setRejecting(true)}>
                {L('退回…', 'Send back…')}
              </button>
              <button
                type="button"
                className="btn primary"
                data-act="app-agree"
                disabled={action.isPending || (judge && ask.needReason && !reason.trim())}
                onClick={() => answer(true, judge && ask.needReason ? reason.trim() : undefined)}
              >
                {L('同意', 'Agree')}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  if (ask.type === 'choose') {
    const options = ask.step.decision?.options ?? [];
    const id = (o: { id?: string; label: string }) => o.id || o.label;
    const chosen = options.find(o => id(o) === picked);
    return (
      <div className="ax-bar">
        {options.map(o => (
          <label className="ax-option" key={id(o)}>
            <input
              type="radio"
              name="app-choice"
              checked={picked === id(o)}
              onChange={() => setPicked(id(o))}
            />
            {o.label}
          </label>
        ))}
        <input
          value={reason}
          onChange={e => setReason(e.target.value)}
          placeholder={L('理由（選填）', 'Reason (optional)')}
          aria-label={L('理由', 'Reason')}
        />
        <button
          type="button"
          className="btn primary"
          disabled={action.isPending || !chosen}
          onClick={() =>
            run(
              'choose',
              { optionId: picked, ...(reason.trim() ? { reason: reason.trim() } : {}) },
              t('已選擇「{label}」', { label: chosen?.label ?? '' }),
            )
          }
        >
          {chosen ? L(`選「${chosen.label}」`, `Choose “${chosen.label}”`) : L('先選一個', 'Pick one')}
        </button>
      </div>
    );
  }

  if (ask.type === 'qa') {
    const open = ask.step.actions?.find(a => a.state !== 'done');
    return (
      <div className="ax-bar ax-bar-scroll">{open && <CardFlowQa cardId={card.cardId} action={open} />}</div>
    );
  }

  return (
    <div className="ax-bar">
      <button type="button" className="btn primary" onClick={onMore}>
        {L('處理這一步', 'Open this step')}
      </button>
    </div>
  );
}

export function AppCardScreen({
  cardId,
  me,
  onBack,
  openCard,
}: {
  cardId: string;
  me: Me;
  onBack: () => void;
  openCard: (cardId: string) => void;
}) {
  const query = useCardDetail(cardId);
  const people = useParticipants().data ?? [];
  const projects = useProjects().data?.items ?? [];
  const [full, setFull] = useState(false);
  const card = query.data;
  const steps = visibleSteps(card?.workflow?.steps ?? []);
  const plain = card as unknown as Card | undefined;
  const ask: Ask =
    askOf(steps, me.participantId) ??
    (plain && decidingMe(plain, me.participantId)
      ? { type: 'decide', question: plain.decision?.question }
      : plain && !steps.length && verifyingMe(plain, me.participantId, me.memberType === 'human')
        ? { type: 'verify' }
        : null);
  const step = ask?.step ?? currentStep(steps);
  const owner = people.find(p => p.participantId === card?.owner?.participantId);
  return (
    <div className="ax-card" data-testid="app-card">
      <header className="ax-head">
        <button type="button" className="ax-round" aria-label={L('返回', 'Back')} onClick={onBack}>
          ‹
        </button>
        <h1>{L('卡片', 'Card')}</h1>
        <button
          type="button"
          className="ax-round"
          aria-label={L('看完整內容', 'Full details')}
          onClick={() => setFull(true)}
        >
          ⋯
        </button>
      </header>
      {query.isLoading && <p className="muted ax-empty">{t('載入中…')}</p>}
      {query.error && <p className="error ax-empty">{query.error.message}</p>}
      {card && (
        <>
          <div className="ax-card-scroll">
            <div className="ax-card-top">
              <span className="muted small">
                {card.key ?? card.cardId} · {t(card.statusName || card.status)}
              </span>
              <h2>{card.title}</h2>
              <p className={`ax-now${ask ? ' mine' : ''}`}>
                <b>{ask ? L('現在要做：', 'Do now: ') : ''}</b>
                {nowText(card, ask, step)}
              </p>
              <span className="ax-meta muted small">
                {owner && (
                  <>
                    {L('負責', 'Owner')} <Avatar of={owner} /> {owner.name}
                  </>
                )}
                <span>{projects.find(p => p.id === card.project)?.name ?? card.project}</span>
              </span>
            </div>
            {steps.length > 0 && <Timeline steps={steps} current={step?.stepId} />}
            {!!card.messageIds?.length && <Comments ids={card.messageIds} />}
          </div>
          <ActionBar
            key={`${card.cardId}:${step?.stepId}`}
            card={card}
            ask={ask}
            onMore={() => setFull(true)}
          />
        </>
      )}
      {full && (
        <CardDrawer
          cardId={cardId}
          me={me}
          onClose={() => setFull(false)}
          onSelectCard={id => openCard(id)}
        />
      )}
    </div>
  );
}
