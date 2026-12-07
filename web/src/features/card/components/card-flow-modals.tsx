import { useQuery } from '@tanstack/react-query';
import { api } from '../../../shared/api/api';
// 卡片流程步驟輔助彈窗：回報必交項目（flowV2Report）、上游改版／改判／選怎麼處理（flowReviseModal）、改派（flowAssign）、寫原因（flowV2Ask）
import { useState, type FormEvent } from 'react';
import { L, t } from '../../../shared/i18n';
import { Modal } from '../../../shared/ui/modal';
import { toast } from '../../../shared/ui/toast';
import { useCardAction } from '../queries';
import type { CardDetail, FlowReportDocument } from '../types';

export function FlowStepReportModal({
  card,
  stepId,
  conditionId,
  itemKey,
  itemType,
  itemLabel,
  onClose,
}: {
  card: CardDetail;
  stepId: string;
  conditionId: string;
  itemKey: string;
  itemType?: string;
  itemLabel: string;
  onClose: () => void;
}) {
  const action = useCardAction();
  const [value, setValue] = useState('');
  const [docIds, setDocIds] = useState<string[]>([]);
  const canAttach = itemType !== 'sha' && itemKey !== 'sha' && !!card.project;
  const docs = useQuery({
    queryKey: ['files', 'flow-report', card.project],
    queryFn: () =>
      api<{ items: Array<FlowReportDocument & { updatedAt: string }> }>(
        `/api/projects/${encodeURIComponent(card.project)}/docs`,
      ),
    enabled: canAttach,
  });
  const choices = [...(docs.data?.items ?? [])]
    .filter(doc => itemType !== 'image' || /^(png|jpe?g)$/i.test(doc.ext))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 12);
  const canSubmit = itemType === 'image' ? docIds.length > 0 : !!(value.trim() || docIds.length);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    await action.mutateAsync({
      cardId: card.cardId,
      path: `steps/${encodeURIComponent(stepId)}/report`,
      body: {
        conditionId,
        items: [{ key: itemKey, value: value.trim(), ...(docIds.length ? { docIds } : {}) }],
      },
    });
    toast(L('已回報項目', 'Item reported'));
    onClose();
  }

  return (
    <Modal
      title={`${L('回報', 'Report')} · ${itemLabel}`}
      size="narrow"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="flow-report-form"
            className="btn primary"
            disabled={action.isPending || !canSubmit}
          >
            {t('送出')}
          </button>
        </>
      }
    >
      <form id="flow-report-form" className="stack" onSubmit={e => void handleSubmit(e)}>
        <label>
          {itemLabel}
          <textarea rows={3} maxLength={500} value={value} onChange={e => setValue(e.target.value)} />
        </label>
        {canAttach && (
          <fieldset className="flow-pick-docs">
            <legend>{L('附文件區的檔（最多 4 個）', 'Attach project files (up to 4)')}</legend>
            {docs.isLoading ? (
              <span>{t('載入中…')}</span>
            ) : docs.error ? (
              <span role="alert">{docs.error.message}</span>
            ) : choices.length ? (
              choices.map(doc => (
                <label key={doc.docId}>
                  <input
                    type="checkbox"
                    checked={docIds.includes(doc.docId)}
                    disabled={docIds.length >= 4 && !docIds.includes(doc.docId)}
                    onChange={e => {
                      const checked = e.target.checked;
                      setDocIds(ids => (checked ? [...ids, doc.docId] : ids.filter(id => id !== doc.docId)));
                    }}
                  />
                  {doc.name}
                </label>
              ))
            ) : (
              <span>{L('文件區還沒有符合的檔案', 'No matching project files')}</span>
            )}
          </fieldset>
        )}
      </form>
    </Modal>
  );
}

export type FlowReviseMode = 'revise' | 'revise-kind' | 'revise-choice';

// 跟舊版 flowRevise 一樣：三個都是「選一個＋寫一行」，打 revise／revise-kind／revise-choice
export function FlowReviseModal({
  card,
  mode,
  currentKind,
  onClose,
}: {
  card: CardDetail;
  mode: FlowReviseMode;
  /** 改判時：最近一次改版原本的性質，預選另一個 */
  currentKind?: string;
  onClose: () => void;
}) {
  const action = useCardAction();
  const kinds: Array<[string, string]> = [
    ['content', L('內容有改（下一段做到一半會暫停）', 'Content changed (pauses work in progress)')],
    ['text', L('只改文字（只通知）', 'Wording only (notify)')],
  ];
  const conf = {
    revise: {
      title: L('上游改版', 'Announce a change'),
      legend: L('改了什麼性質', 'Kind of change'),
      options: kinds,
      pick: 'content',
      label: L('一行寫改了什麼（下一段會看到）', 'What changed, in one line'),
      keys: ['kind', 'note'],
      ok: L('送出改版', 'Send'),
      done: L('已通知下一段', 'Next stage notified'),
    },
    'revise-kind': {
      title: L('改判這次改版', 'Reclassify the change'),
      legend: L('改成', 'Change to'),
      options: kinds,
      pick: currentKind === 'content' ? 'text' : 'content',
      label: L('原因', 'Reason'),
      keys: ['kind', 'reason'],
      ok: L('改判', 'Reclassify'),
      done: L('已改判', 'Reclassified'),
    },
    'revise-choice': {
      title: L('上游改版了，怎麼處理', 'Upstream changed: what now'),
      legend: L('選一個', 'Pick one'),
      options: [
        ['continue', L('繼續（照舊版）', 'Continue with the old version')],
        ['redo', L('重做（照新版，從第一步）', 'Redo with the new version, from the first step')],
        ['back', L('退回上一段', 'Send back upstream')],
      ] as Array<[string, string]>,
      pick: '',
      label: L('理由（三種都要寫）', 'Reason (required)'),
      keys: ['choice', 'reason'],
      ok: L('確定', 'Confirm'),
      done: L('已處理', 'Done'),
    },
  }[mode];
  const [pick, setPick] = useState(conf.pick);
  const [note, setNote] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pick || !note.trim()) {
      toast(L('要選一個、寫一行', 'Pick one and write a line'));
      return;
    }
    await action.mutateAsync({
      cardId: card.cardId,
      path: mode,
      body: { [conf.keys[0]]: pick, [conf.keys[1]]: note.trim() },
    });
    toast(conf.done);
    onClose();
  }

  return (
    <Modal
      title={conf.title}
      size="narrow"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('取消')}
          </button>
          <button type="submit" form="flow-revise-form" className="btn primary" disabled={action.isPending}>
            {conf.ok}
          </button>
        </>
      }
    >
      <form id="flow-revise-form" className="stack" onSubmit={e => void handleSubmit(e)}>
        <fieldset className="stack">
          <legend className="small">{conf.legend}</legend>
          {conf.options.map(([value, label]) => (
            <label key={value} className="radio-card">
              <input
                type="radio"
                name="pick"
                value={value}
                checked={pick === value}
                required
                onChange={() => setPick(value)}
              />{' '}
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <label className="field">
          <span>{conf.label}</span>
          <textarea rows={2} maxLength={300} required value={note} onChange={e => setNote(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}

interface StepPerson {
  participantId: string;
  name: string;
  memberType?: string;
  online?: boolean;
  busy?: number;
  duty?: string;
}

// 跟舊版 flowAssign 一樣：候選人從 steps/:id/people 拿（同角色、扣掉現在做的那位），原因必填，送 { to, reason }
export function FlowAssignModal({
  card,
  stepId,
  stepName,
  doerId,
  doerName,
  onClose,
}: {
  card: CardDetail;
  stepId: string;
  stepName: string;
  doerId?: string;
  doerName?: string;
  onClose: () => void;
}) {
  const action = useCardAction();
  const people = useQuery({
    queryKey: ['card', card.cardId, 'step-people', stepId],
    queryFn: () =>
      api<{ candidates?: StepPerson[] }>(
        `/api/cards/${encodeURIComponent(card.cardId)}/steps/${encodeURIComponent(stepId)}/people`,
      ),
  });
  const list = (people.data?.candidates ?? []).filter(p => p.participantId !== doerId);
  const [picked, setPicked] = useState('');
  const [reason, setReason] = useState('');
  const to = picked || list[0]?.participantId || '';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!to || !reason.trim()) return;
    await action.mutateAsync({
      cardId: card.cardId,
      path: `steps/${encodeURIComponent(stepId)}/assign`,
      body: { to, reason: reason.trim() },
    });
    toast(L('已改派步驟負責人', 'Step assignee updated'));
    onClose();
  }

  return (
    <Modal
      title={`${L('改派負責人', 'Reassign step')} · ${stepName}`}
      size="narrow"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="flow-assign-form"
            className="btn primary"
            disabled={action.isPending || !to || !reason.trim()}
          >
            {L('改派', 'Reassign')}
          </button>
        </>
      }
    >
      <form id="flow-assign-form" className="stack" onSubmit={e => void handleSubmit(e)}>
        {doerName && <p>{L(`現在給 @${doerName}`, `Now @${doerName}`)}</p>}
        {people.isLoading ? (
          <span>{t('載入中…')}</span>
        ) : people.error ? (
          <span role="alert">{people.error.message}</span>
        ) : list.length ? (
          <fieldset className="flow-pick">
            <legend>{L('改給', 'Give it to')}</legend>
            {list.map(p => (
              <label key={p.participantId} className="flow-opt">
                <input
                  type="radio"
                  name="to"
                  value={p.participantId}
                  checked={to === p.participantId}
                  onChange={() => setPicked(p.participantId)}
                />
                <span className="flow-pick-who">
                  <b>{p.name}</b>
                  {p.memberType === 'ai' && <span className="wf-tag sys">AI</span>}
                </span>
                <span className="muted small">
                  {p.online ? L('在線', 'Online') : L('不在線', 'Offline')}
                  {' · '}
                  {L(`手上 ${p.busy || 0} 張`, `${p.busy || 0} in progress`)}
                  {p.duty ? ` · ${p.duty}` : ''}
                </span>
              </label>
            ))}
          </fieldset>
        ) : (
          <span>{L('沒有別人可以給', 'Nobody else can take it')}</span>
        )}
        <label className="field">
          <span>
            {L(
              '原因（必填，會留在卡片紀錄，也告訴對方）',
              'Reason (required; kept in the card log and sent to them)',
            )}
          </span>
          <textarea
            rows={3}
            maxLength={300}
            required
            value={reason}
            onChange={e => setReason(e.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
}

// 寫原因再送（跟舊版 flowV2Ask 的單欄位一樣）：檢查項目退回、推翻 AI、代勾
export function FlowReasonModal({
  title,
  label,
  okText,
  initial = '',
  pending,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  okText: string;
  initial?: string;
  pending?: boolean;
  onSubmit: (reason: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState(initial);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return;
    await onSubmit(reason.trim());
    onClose();
  }

  return (
    <Modal
      title={title}
      size="narrow"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="flow-reason-form"
            className="btn primary"
            disabled={pending || !reason.trim()}
          >
            {okText}
          </button>
        </>
      }
    >
      <form id="flow-reason-form" className="stack" onSubmit={e => void handleSubmit(e)}>
        <label className="field">
          <span>{label}</span>
          <textarea
            rows={3}
            maxLength={500}
            required
            value={reason}
            onChange={e => setReason(e.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
}
