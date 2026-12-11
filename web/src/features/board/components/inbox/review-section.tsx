// 請你審查：看變更、通過、要改…；通過後可直接同意 commit
import { useState } from 'react';
import { api } from '../../../../shared/api/api';
import { L, t } from '../../../../shared/i18n';
import { oneLine, type CodeReviewAsk } from '../../../../shared/todo';
import { CompareLinks, hasCompareLink } from '../../../../shared/ui/compare-links';
import { DiffModal } from '../../../../shared/ui/diff-modal';
import { toast } from '../../../../shared/ui/toast';
import type { InboxWrites } from '../../inbox-queries';
import type { InboxActions } from '../../inbox-types';
import { ReasonModal } from '../reason-modal';
import { Section } from './section';

interface Done extends CodeReviewAsk {
  result: 'pass' | 'changes';
  canCommit: boolean;
  approved: boolean;
}

const short = (v = '') => (/^[0-9a-f]{40}$/.test(v) ? v.slice(0, 7) : v);

export function ReviewSection({ items, writes, actions }: Props) {
  // 這次開頁回過的審查留一列結果
  const [done, setDone] = useState<Done[]>([]);
  const [changing, setChanging] = useState<CodeReviewAsk | null>(null);
  const [diffOf, setDiffOf] = useState<CodeReviewAsk | null>(null);
  const pending = items.filter(x => !done.some(d => d.cardId === x.cardId));
  if (!pending.length && !done.length) return null;

  async function answer(x: CodeReviewAsk, result: 'pass' | 'changes', comment?: string) {
    const combined = result === 'pass' && x.humanPass === 'combined' && x.canApproveCommit;
    const out = await api<{ state: string; approvedCommit?: boolean }>(
      `/api/cards/${encodeURIComponent(x.cardId)}/review`,
      {
        method: 'POST',
        body: {
          version: x.version,
          roundId: x.roundId || x.messageId,
          result,
          comment,
          ...(combined ? { approveCommit: true } : {}),
        },
      },
    );
    const canCommit = out.state === 'passed' && !!x.canApproveCommit;
    setDone(old => [...old, { ...x, result, canCommit, approved: !!out.approvedCommit }]);
    if (result === 'changes') toast(t('已退回作者'));
    else if (out.approvedCommit) toast(t('已通過，同時同意 commit'));
    else toast(out.state === 'passed' ? t('已通過') : t('已通過，還要再 1 位'));
    void writes.refresh();
  }
  async function approveCommit(x: Done) {
    if (!x.messageId || !x.sequence) return;
    try {
      await writes.postMessage({
        project: x.project,
        replyToMessageId: x.messageId,
        text: `[回覆] 同意 commit（針對第 ${x.sequence} 則），請附完整 40 碼 SHA`,
        requestId: `rvcommit:${x.cardId}:${x.version}`,
      });
      setDone(old => old.map(d => (d.cardId === x.cardId ? { ...d, approved: true } : d)));
      toast(t('已同意 commit'));
    } catch (err) {
      toast((err as Error).message);
    }
  }
  const changes = (x: CodeReviewAsk) => (
    <button
      type="button"
      className="link small change-link"
      data-change-card={x.cardId}
      data-change-round={x.roundId || ''}
      onClick={() => actions.reviewChanges(x.cardId, x.roundId || null)}
    >
      {t('看程式變更 ›')}
    </button>
  );

  return (
    <Section
      className="wreview"
      title={t('請你審查')}
      count={pending.length}
      hint={t('按「要改…」要寫一句意見才送得出去。')}
    >
      {pending.map(x => (
        <div key={x.cardId} className="sugg-row rv-ask" data-rv-row={x.cardId}>
          <div className="sugg-main">
            <b>
              {t('請你審查：')}
              <button
                type="button"
                className="link"
                data-rv-open={x.cardId}
                onClick={() => actions.openCard(x.cardId)}
              >
                {x.cardId}
              </button>{' '}
              {x.title}
            </b>
            <span className="muted small">
              {t('作者')} {x.author?.name} · {t('版本')} <code className="rv-ver">{short(x.version)}</code> ·
              「{oneLine(x.note ?? '', 80)}」
            </span>
            {x.diffDocId && (
              <button
                type="button"
                className="link small"
                data-rv-diff={x.diffDocId}
                onClick={() => setDiffOf(x)}
              >
                {t('看 diff')}
              </button>
            )}
            {(x.branch || hasCompareLink(x)) && (
              <span className="small rv-mine-links">
                {x.branch && t(`分支 ${x.branch}`)}
                {hasCompareLink(x) && (
                  <>
                    {' · '}
                    <CompareLinks
                      compareUrl={x.compareUrl}
                      comparisons={x.comparisons}
                      label={L('看比較', 'Compare')}
                    />
                  </>
                )}
              </span>
            )}
          </div>
          <div className="sugg-actions">
            {changes(x)}
            <button
              type="button"
              className="btn small"
              data-rv-changes={x.cardId}
              onClick={() => setChanging(x)}
            >
              {t('要改…')}
            </button>
            <button
              type="button"
              className="btn small primary"
              data-rv-pass={x.cardId}
              onClick={() => void answer(x, 'pass').catch(err => toast(err.message))}
            >
              {t('通過')}
            </button>
          </div>
        </div>
      ))}
      {done.map(x => (
        <div key={x.cardId} className="sugg-row rv-ask done" data-rv-done={x.cardId}>
          <div className="sugg-main">
            <b>
              {x.result === 'pass' ? t('✅ 已通過') : t('↩ 已退回')}：{x.cardId} {x.title}
            </b>
            <span className="muted small">
              {t('版本')} <code className="rv-ver">{short(x.version)}</code>
              {x.approved && t(' · 已同意 commit')}
            </span>
          </div>
          <div className="sugg-actions">
            {changes(x)}
            {x.result === 'pass' && x.canCommit && !x.approved && (
              <button
                type="button"
                className="btn small primary"
                data-rv-commit={x.cardId}
                onClick={() => void approveCommit(x)}
              >
                {t('同意 commit')}
              </button>
            )}
          </div>
        </div>
      ))}
      {diffOf?.diffDocId && (
        <DiffModal project={diffOf.project} docId={diffOf.diffDocId} onClose={() => setDiffOf(null)} />
      )}
      {changing && (
        <ReasonModal
          onClose={() => setChanging(null)}
          request={{
            title: t(`要改：${changing.cardId}`),
            label: t('意見'),
            placeholder: t('哪裡要改、為什麼'),
            confirm: t('送出'),
            emptyText: t('要寫一句意見才送得出去。意見寫在卡片紀錄，群組只發一句短通知。'),
            maxLength: 1000,
            formId: 'rv-cmt',
            submit: reason => answer(changing, 'changes', reason),
          }}
        />
      )}
    </Section>
  );
}
interface Props {
  items: CodeReviewAsk[];
  writes: InboxWrites;
  actions: InboxActions;
}
