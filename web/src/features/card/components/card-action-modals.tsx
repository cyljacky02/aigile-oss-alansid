// 卡片抽屜輔助彈窗：交接（四欄）與關聯卡片管理
import { useState, type FormEvent } from 'react';
import type { Participant } from '../../../shared/api/types';
import { CardPicker } from '../../../shared/card-pick';
import { t } from '../../../shared/i18n';
import { Modal } from '../../../shared/ui/modal';
import { Select } from '../../../shared/ui/select';
import { toast } from '../../../shared/ui/toast';
import { useCardAction } from '../queries';
import type { CardDetail } from '../types';

export function CardHandoverModal({
  card,
  participants,
  meId,
  onClose,
}: {
  card: CardDetail;
  participants: Participant[];
  meId: string;
  onClose: () => void;
}) {
  const action = useCardAction();
  const candidates = participants.filter(p => p.participantId !== meId);
  const [toId, setToId] = useState(candidates[0]?.participantId ?? '');
  const [progress, setProgress] = useState('');
  const [nextStep, setNextStep] = useState('');
  const [changes, setChanges] = useState('');
  const [caution, setCaution] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!toId) return;
    await action.mutateAsync({
      cardId: card.cardId,
      path: 'handover',
      body: {
        toId,
        progress: progress.trim(),
        nextStep: nextStep.trim(),
        changes: changes.trim(),
        caution: caution.trim(),
        version: card.version,
      },
    });
    toast(t('已交接'));
    onClose();
  }

  return (
    <Modal
      title={t('交接卡片')}
      size="form"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="card-handover-form"
            className="btn primary"
            disabled={action.isPending || !toId}
            data-testid="card-handover-submit"
          >
            {action.isPending ? t('交接中…') : t('確認交接')}
          </button>
        </>
      }
    >
      <form id="card-handover-form" className="stack" onSubmit={e => void handleSubmit(e)}>
        <label>
          {t('交接給')}
          <Select
            label={t('交接給')}
            member
            value={toId}
            options={candidates.map(p => ({ value: p.participantId, label: p.name }))}
            onChange={setToId}
          />
        </label>
        <div className="inl-field">
          <label>
            {t('目前進度')}
            <textarea
              rows={2}
              required
              maxLength={500}
              value={progress}
              onChange={e => setProgress(e.target.value)}
            />
          </label>
          <CardPicker project={card.project} selfId={card.cardId} />
        </div>
        <div className="inl-field">
          <label>
            {t('下一步')}
            <textarea
              rows={2}
              required
              maxLength={500}
              value={nextStep}
              onChange={e => setNextStep(e.target.value)}
            />
          </label>
          <CardPicker project={card.project} selfId={card.cardId} />
        </div>
        <label>
          {t('改了什麼')}
          <textarea rows={2} maxLength={500} value={changes} onChange={e => setChanges(e.target.value)} />
        </label>
        <label>
          {t('注意事項')}
          <textarea rows={2} maxLength={500} value={caution} onChange={e => setCaution(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}

export function CardLinkModal({ card, onClose }: { card: CardDetail; onClose: () => void }) {
  const action = useCardAction();
  const [targetId, setTargetId] = useState('');
  const [relation, setRelation] = useState<'blockedBy' | 'blocks' | 'related'>('related');

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    const id = targetId.trim().toUpperCase();
    if (!id) return;
    await action.mutateAsync({
      cardId: card.cardId,
      path: 'links',
      // 伺服器讀 kind 與 cardId（跟舊版 openLinkModal 一樣）；種類值 blockedBy／blocks／related 相同
      body: { kind: relation, cardId: id },
    });
    setTargetId('');
    toast(t('已新增關聯'));
  }

  return (
    <Modal
      title={t('管理卡片關聯')}
      size="narrow"
      onClose={onClose}
      foot={
        <button type="button" className="btn" onClick={onClose}>
          {t('關閉')}
        </button>
      }
    >
      <form className="stack" onSubmit={e => void handleAdd(e)}>
        <label>
          {t('關聯類型')}
          <Select
            label={t('關聯類型')}
            value={relation}
            options={[
              { value: 'related', label: '相關卡片' },
              { value: 'blockedBy', label: '等這張卡完成（前置）' },
              { value: 'blocks', label: '卡住這張卡（後續）' },
            ]}
            onChange={v => setRelation(v as 'blockedBy' | 'blocks' | 'related')}
          />
        </label>
        <label>
          {t('目標卡號')}
          <input
            required
            placeholder="PLAT-123"
            value={targetId}
            onChange={e => setTargetId(e.target.value)}
          />
        </label>
        <div className="row end">
          <button type="submit" className="btn primary small" disabled={action.isPending}>
            {t('加入關聯')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
