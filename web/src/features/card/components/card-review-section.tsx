// 卡片抽屜內的審查區塊、送審彈窗、回覆審查與程式變更（看比較）彈窗
import { useState, type FormEvent } from 'react';
import { getToken } from '../../../shared/auth/session';
import { workspaceHeaders } from '../../../shared/auth/store';
import { NOTE_TYPE } from '../../../shared/cards';
import { L, t } from '../../../shared/i18n';
import { CompareLinks, hasCompareLink } from '../../../shared/ui/compare-links';
import { Modal } from '../../../shared/ui/modal';
import { Select } from '../../../shared/ui/select';
import { toast } from '../../../shared/ui/toast';
import { shortSha, shortTime } from '../logic';
import { ChangeReviewInfo } from './change-review-info';
import { ChangeViewer } from './change-viewer';
import { useCardAction, useReviewChangesManifest, useReviewSettings } from '../queries';
import type { CardDetail, ReviewPerson } from '../types';

const RV_STATE_LABEL: Record<string, [string, string]> = {
  none: ['還沒送審', ''],
  waiting: ['等審查', 'wait'],
  changes: ['要改', 'bad'],
  passed: ['✅ 已審查', 'ok'],
  void: ['通過已作廢', 'warn'],
};

const RV_TOOL: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  copilot: 'Copilot',
  antigravity: 'Antigravity',
};

function rvToolName(p: ReviewPerson): string {
  return p.tool ? RV_TOOL[p.tool] || p.tool : L('工具不明', 'Tool unknown');
}

export function RvWho({ person }: { person: ReviewPerson }) {
  const isAi = person.kind === 'ai';
  const cls = !isAi ? 'human' : person.tool && person.model ? 'ai' : 'unk';
  const tag = isAi
    ? `AI · ${rvToolName(person)} · ${person.model || L('模型不明', 'Model unknown')}`
    : L('人', 'Person');
  return (
    <>
      {person.name} <span className={`rv-tag ${cls}`}>{tag}</span>
    </>
  );
}

function rvRuleLine(
  rule: CardDetail['review'] extends infer R ? (R extends { rule: infer X } ? X : never) : never,
  author?: ReviewPerson,
  rev?: ReviewPerson,
): string {
  if (!rule || !rule.differ || rule.differ === 'any' || !author || !rev) return '';
  if (author.kind !== 'ai' || rev.kind !== 'ai') return '';
  if (rule.differ === 'vendor' && !rev.tool) {
    return L(
      '這隻 AI 的工具不明，當作跟作者不一樣。',
      "This AI's tool is unknown, so it counts as different from the author.",
    );
  }
  if (!rev.model) {
    return L(
      '這隻 AI 沒回報模型，當作跟作者不一樣。',
      "This AI didn't report its model, so it counts as different from the author.",
    );
  }
  if (rule.differ === 'vendor' && author.tool) {
    return L(
      `專案規則：不同家。寫的是 ${rvToolName(author)}、審的是 ${rvToolName(rev)}，符合。`,
      `Project rule: different vendor. Written with ${rvToolName(author)}, reviewed with ${rvToolName(rev)}: OK.`,
    );
  }
  const differZh = rule.differ === 'model' ? '不同模型' : rule.differ === 'vendor' ? '不同家' : rule.differ;
  const differEn =
    rule.differ === 'model' ? 'different model' : rule.differ === 'vendor' ? 'different vendor' : rule.differ;
  if (!author.model) {
    return L(
      `專案規則：${differZh}。作者沒回報模型，當作不一樣。`,
      `Project rule: ${differEn}. Author didn't report a model, so it counts as different.`,
    );
  }
  return L(
    `專案規則：${differZh}。寫的是 ${author.model}、審的是 ${rev.model}，符合。`,
    `Project rule: ${differEn}. Written with ${author.model}, reviewed with ${rev.model}: OK.`,
  );
}

export function CardReviewSection({
  card,
  meId,
  canRequest,
  onOpenChanges,
}: {
  card: CardDetail;
  meId: string;
  canRequest: boolean;
  onOpenChanges: (roundId?: string) => void;
}) {
  const [reqOpen, setReqOpen] = useState(false);
  const [answerOpen, setAnswerOpen] = useState<'pass' | 'changes' | null>(null);
  const [comment, setComment] = useState('');
  const action = useCardAction();

  if (card.type === '決策' || card.type === NOTE_TYPE) return null;

  const r = card.review;
  const upload = card.changeUploads?.[0];
  const uploadMore = (card.changeUploads?.length ?? 0) - 1;
  if (!r && !upload) return null;

  const canAnswer =
    r?.state === 'waiting' && (r.reviewers ?? []).some(x => x.participantId === meId && !x.result);

  async function submitAnswer(e: FormEvent) {
    e.preventDefault();
    if (!answerOpen) return;
    if (answerOpen === 'changes' && !comment.trim()) {
      toast(t('退回修改請填寫審查意見'));
      return;
    }
    await action.mutateAsync({
      cardId: card.cardId,
      path: 'review',
      // 帶送審的 version 與 roundId；沒帶 version 伺服器回 409 VERSION_MISMATCH
      body: { version: r?.version, roundId: r?.roundId, result: answerOpen, comment: comment.trim() },
    });
    toast(answerOpen === 'pass' ? t('已通過審查') : t('已退回修改'));
    setComment('');
    setAnswerOpen(null);
  }

  return (
    <div className="stack" data-testid="card-review-section">
      {r && (
        <div className={`rv-box rv-${r.state}`} data-rv-card={card.cardId}>
          <div className="rv-head">
            <b>{r.roundId ? L('審查與程式變更', 'Review & code changes') : t('審查')}</b>{' '}
            <span className={`rv-pill ${RV_STATE_LABEL[r.state]?.[1] ?? ''}`}>
              {t(RV_STATE_LABEL[r.state]?.[0] ?? r.state)}
            </span>
          </div>

          {r.state === 'none' && (
            <>
              <p className="small">
                {r.rule.cards === 'all'
                  ? L(
                      `這個專案的卡要 ${r.rule.need} 位審查通過，才能整合上線。`,
                      `Cards in this project need ${r.rule.need} review approval(s) before integration.`,
                    )
                  : L(
                      `這個專案的程式卡要 ${r.rule.need} 位審查通過，才能整合上線。`,
                      `Code cards in this project need ${r.rule.need} review approval(s) before integration.`,
                    )}
              </p>
              {canRequest && (
                <button
                  type="button"
                  className="btn small primary"
                  data-act="rv-request"
                  data-testid="card-review-request-btn"
                  onClick={() => setReqOpen(true)}
                >
                  {t('送審')}
                </button>
              )}
            </>
          )}

          {r.state === 'waiting' && (
            <>
              <p className="small">
                {t('送審')} <code>{shortSha(r.version)}</code>
                {r.branch ? ` · ${t('分支')} ${r.branch}` : ''}
              </p>
              <ul className="rv-revs">
                {(r.reviewers ?? []).map(rev => (
                  <li key={rev.participantId}>
                    {rev.name} · {rev.result === 'pass' ? t('通過') : t('還沒審')}
                  </li>
                ))}
              </ul>
              {canAnswer && (
                <div className="row">
                  <button type="button" className="btn small primary" onClick={() => setAnswerOpen('pass')}>
                    {L('通過', 'Pass')}
                  </button>
                  <button type="button" className="btn small" onClick={() => setAnswerOpen('changes')}>
                    {L('要修改', 'Request changes')}
                  </button>
                </div>
              )}
            </>
          )}

          {r.state === 'changes' && r.changes && (
            <>
              <p className="small">
                <RvWho person={r.changes.by} /> · <code>{shortSha(r.changes.version)}</code>
              </p>
              <p className="rv-comment bad">{r.changes.comment}</p>
              {canRequest && (
                <button type="button" className="btn small primary" onClick={() => setReqOpen(true)}>
                  {t('重新送審')}
                </button>
              )}
            </>
          )}

          {r.state === 'passed' &&
            r.passed &&
            (() => {
              const ruleNote = rvRuleLine(r.rule, r.requestedBy, r.passed.by);
              return (
                <>
                  <p className="small">
                    <RvWho person={r.passed.by} /> {t('通過')} <code>{shortSha(r.passed.version)}</code>
                  </p>
                  {ruleNote && <p className="muted small rv-rule">{ruleNote}</p>}
                  {r.passed.comment && (
                    <p className="small">
                      {t('意見：')}
                      {r.passed.comment}
                    </p>
                  )}
                </>
              );
            })()}

          {r.state === 'void' && (
            <>
              <p className="muted small">{t('程式改過，原本的通過就不算。請重新送審。')}</p>
              {canRequest && (
                <button type="button" className="btn small primary" onClick={() => setReqOpen(true)}>
                  {t('重新送審')}
                </button>
              )}
            </>
          )}

          {hasCompareLink(r) && (
            <div>
              <CompareLinks
                compareUrl={r.compareUrl}
                comparisons={r.comparisons}
                label={L('在 GitHub 比較 ↗', 'Compare on GitHub ↗')}
              />
            </div>
          )}

          {r.roundId && (
            <button
              type="button"
              className="link small change-link"
              data-testid="card-review-changes-btn"
              onClick={() => onOpenChanges(r.roundId)}
            >
              {L('看比較 ›', 'View comparison ›')}
            </button>
          )}
        </div>
      )}

      {upload && (
        <div className="rv-box rv-none" data-change-uploads={card.cardId}>
          <div className="rv-head">
            <b>{L('程式變更', 'Code changes')}</b>{' '}
            <span className="rv-pill">{L('只上傳比較，沒有送審', 'Comparison only, not reviewed')}</span>
          </div>
          <p className="small">
            <code>{shortSha(upload.version)}</code> · {upload.files} {L('檔', 'files')} +{upload.added}／−
            {upload.removed}
            {upload.by?.name ? ` · ${upload.by.name}` : ''}
            {upload.at ? ` · ${shortTime(upload.at)}` : ''}
            {uploadMore > 0 ? (
              <>
                {' '}
                · <span className="muted">{L(`之前還有 ${uploadMore} 版`, `${uploadMore} earlier`)}</span>
              </>
            ) : null}
          </p>
          {upload.note && <p className="small">{upload.note}</p>}
          <button
            type="button"
            className="link small change-link"
            onClick={() => onOpenChanges(upload.roundId)}
          >
            {L('看比較 ›', 'View comparison ›')}
          </button>
        </div>
      )}

      {reqOpen && <ReviewRequestModal card={card} meId={meId} onClose={() => setReqOpen(false)} />}

      {answerOpen && (
        <Modal
          title={answerOpen === 'pass' ? L('審查通過', 'Approve review') : L('退回修改', 'Request changes')}
          size="narrow"
          onClose={() => setAnswerOpen(null)}
          foot={
            <>
              <button type="button" className="btn" onClick={() => setAnswerOpen(null)}>
                {t('取消')}
              </button>
              <button type="submit" form="rv-answer-form" className="btn primary" disabled={action.isPending}>
                {t('送出')}
              </button>
            </>
          }
        >
          <form id="rv-answer-form" className="stack" onSubmit={e => void submitAnswer(e)}>
            <label>
              {t('審查意見')}
              <textarea
                rows={3}
                required={answerOpen === 'changes'}
                maxLength={1000}
                value={comment}
                onChange={e => setComment(e.target.value)}
              />
            </label>
          </form>
        </Modal>
      )}
    </div>
  );
}

function ReviewRequestModal({
  card,
  meId,
  onClose,
}: {
  card: CardDetail;
  meId: string;
  onClose: () => void;
}) {
  const settings = useReviewSettings(card.project);
  const action = useCardAction();
  const r = card.review;
  const [version, setVersion] = useState(
    r?.state === 'changes' || r?.state === 'void' ? '' : (r?.version ?? ''),
  );
  const [branch, setBranch] = useState(r?.branch ?? '');
  const [note, setNote] = useState('');
  const [isCode, setIsCode] = useState(true);
  const [reviewerId, setReviewerId] = useState('');
  const [diffFile, setDiffFile] = useState<File | null>(null);
  const [declared, setDeclared] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const pool = (settings.data?.eligible ?? []).filter(p => p.participantId !== meId);
  const allowDiffUpload = !!settings.data?.settings?.diffUpload;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setUploadError('');
    if (diffFile && !declared) {
      setUploadError(
        L(
          `附 diff 前要勾選聲明：${settings.data?.declaration ?? ''}`,
          `Check the declaration before uploading diff: ${settings.data?.declaration ?? ''}`,
        ),
      );
      return;
    }

    let diffDocId: string | undefined;
    if (diffFile) {
      const token = getToken();
      const res = await fetch(
        `/api/cards/${encodeURIComponent(card.cardId)}/review-diff?declared=review-diff&version=${encodeURIComponent(version.trim())}`,
        {
          method: 'POST',
          headers: { ...workspaceHeaders(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: diffFile,
        },
      );
      const j = (await res.json().catch(() => ({}))) as { docId?: string; error?: { message?: string } };
      if (!res.ok) {
        setUploadError(j.error?.message || `HTTP ${res.status}`);
        return;
      }
      diffDocId = j.docId;
    }

    await action.mutateAsync({
      cardId: card.cardId,
      path: 'review-request',
      body: {
        version: version.trim(),
        note: note.trim(),
        ...(branch.trim() ? { branch: branch.trim() } : {}),
        ...(reviewerId ? { reviewerId } : {}),
        ...(diffDocId ? { diffDocId } : {}),
        isCode,
      },
    });
    toast(t('已送審'));
    onClose();
  }

  return (
    <Modal
      title={t('送審')}
      size="narrow"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('取消')}
          </button>
          <button type="submit" form="rv-req-form" className="btn primary" disabled={action.isPending}>
            {action.isPending ? t('送出中…') : t('送審')}
          </button>
        </>
      }
    >
      <form id="rv-req-form" className="rv-form stack" onSubmit={e => void handleSubmit(e)}>
        <label>
          {t('要審的版本')}
          <input
            name="version"
            required
            maxLength={80}
            placeholder={t('40 碼 SHA 或 diff 指紋')}
            value={version}
            onChange={e => setVersion(e.target.value)}
          />
        </label>
        <label>
          {t('分支')}
          <input
            name="branch"
            maxLength={100}
            placeholder="feat/..."
            value={branch}
            onChange={e => setBranch(e.target.value)}
          />
        </label>
        {allowDiffUpload && (
          <div className="rv-diff stack">
            <label>
              {L('diff 檔（選填）', 'Diff file (optional)')}
              <input
                type="file"
                accept=".diff,.patch,.txt,text/plain"
                onChange={e => setDiffFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <label className="rv-check">
              <input type="checkbox" checked={declared} onChange={e => setDeclared(e.target.checked)} />
              <span>{settings.data?.declaration || L('確認不含機密資料', 'Confirmed no secrets')}</span>
            </label>
          </div>
        )}
        {uploadError && (
          <p className="error" role="alert">
            {uploadError}
          </p>
        )}
        <label>
          {t('改了什麼、怎麼驗證')}
          <textarea
            name="note"
            rows={3}
            required
            maxLength={500}
            value={note}
            onChange={e => setNote(e.target.value)}
          />
        </label>
        <label className="rv-check">
          <input type="checkbox" checked={isCode} onChange={e => setIsCode(e.target.checked)} />
          <span>
            {t('這是程式卡')}
            {branch.trim() && (
              <span className="muted small" data-rv-auto="">
                {L('（自動判斷：有附分支）', ' (auto: branch attached)')}
              </span>
            )}
          </span>
        </label>
        <label>
          {t('審查者（選填）')}
          <Select
            label={t('審查者（選填）')}
            member
            value={reviewerId}
            options={[
              { value: '', label: '平台自動挑' },
              ...pool.map(p => ({
                value: p.participantId,
                label: `${p.name}（${t('手上 {n} 件', { n: p.load })}）`,
                keep: true,
              })),
            ]}
            onChange={setReviewerId}
          />
        </label>
      </form>
    </Modal>
  );
}

export function ReviewChangesModal({
  card,
  initialRoundId,
  onClose,
}: {
  card: CardDetail;
  initialRoundId?: string;
  onClose: () => void;
}) {
  const rounds = (card.review?.history ?? []).filter(h => h.ev === 'request' && h.roundId);
  const uploads = card.changeUploads ?? [];
  const entries = [
    ...rounds.map((r, i) => ({
      roundId: r.roundId!,
      label: `${t('第 {n} 輪', { n: i + 1 })} · ${shortSha(r.version)}`,
      version: r.version,
      note: r.note,
      at: r.at,
      by: r.by,
      upload: false,
      roundState: r.roundState,
      approvedBeforeVoid: r.approvedBeforeVoid,
      tests: r.tests,
    })),
    ...[...uploads].reverse().map((u, index) => ({
      roundId: u.roundId,
      label: `${L(`只上傳比較 #${index + 1}`, `Comparison only #${index + 1}`)} · ${shortSha(u.version)}${u.at ? ` · ${shortTime(u.at)}` : ''}${u.summaryOnly ? L(' · 只有檔名', ' · names only') : ''}`,
      version: u.version,
      note: u.note,
      at: u.at,
      by: u.by,
      upload: true,
      roundState: undefined,
      approvedBeforeVoid: undefined,
      tests: undefined,
    })),
  ].sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
  const [roundId, setRoundId] = useState(initialRoundId || entries[entries.length - 1]?.roundId || '');
  const activeEntry = entries.find(en => en.roundId === roundId);
  const { data, isLoading, error } = useReviewChangesManifest(card.cardId, roundId || null);
  const manifest = data?.manifest;

  return (
    <Modal
      title={`${L('程式變更', 'Code changes')} · ${card.cardId}`}
      size="change-modal"
      onClose={onClose}
      foot={
        <button type="button" className="btn" onClick={onClose}>
          {t('關閉')}
        </button>
      }
    >
      <div className="stack" data-testid="review-changes-modal">
        {entries.length > 1 && (
          <Select
            label={L('送審輪次', 'Review round')}
            menuMax={380}
            value={roundId}
            options={entries.map(en => ({ value: en.roundId, label: en.label, keep: true }))}
            onChange={setRoundId}
          />
        )}
        {isLoading && <p className="muted">{t('載入中…')}</p>}
        {error && <p className="error">{(error as Error).message}</p>}
        {!isLoading && activeEntry?.upload && (
          <>
            <div className="change-banner neutral" data-change-upload="">
              {L('只上傳比較（沒有送審）', 'Comparison only (not submitted for review)')} ·{' '}
              {shortSha(activeEntry.version)} · {activeEntry.by?.name || ''}
              {activeEntry.at ? ` ${shortTime(activeEntry.at)}` : ''}
            </div>
            <section className="cc-review">
              {activeEntry.note && <p data-nt="">{activeEntry.note}</p>}
              <small>
                {L('上傳', 'Uploaded by')} · {activeEntry.by?.name || ''} ·{' '}
                {activeEntry.at ? shortTime(activeEntry.at) : ''} ·{' '}
                {manifest?.base ? `${shortSha(manifest.base)} → ` : ''}
                {shortSha(activeEntry.version)}
              </small>
            </section>
          </>
        )}
        {!isLoading && activeEntry && !activeEntry.upload && (
          <ChangeReviewInfo
            entry={activeEntry}
            rounds={rounds}
            history={card.review?.history ?? []}
            manifestVersion={manifest?.version}
            base={manifest?.base}
            onPick={setRoundId}
          />
        )}
        {!isLoading && manifest && (
          <>
            {manifest.contentExpired && (
              <p className="cc-notice">
                {L(
                  '已超過 30 天，只保留檔名、行數與審查紀錄。',
                  'Over 30 days old. File names, counts and review history are retained.',
                )}
              </p>
            )}
            {!manifest.contentExpired && manifest.contentAllowed === false && (
              <p className="cc-notice">
                {manifest.upload || activeEntry?.upload
                  ? L(
                      '此專案只顯示檔名與增刪行數。請在上傳的電腦查看內容。',
                      'Only file names and line counts are available. View the code on the uploading computer.',
                    )
                  : L(
                      '此專案只顯示檔名與增刪行數。請在送審電腦查看內容。',
                      'Only file names and line counts are available. View the code on the submitting computer.',
                    )}
              </p>
            )}
            {manifest.byteLimit && (
              <p className="cc-warning">
                {L(
                  '這次差異超過 2 MB，部分檔案只保留檔名與行數。',
                  'The diff exceeded 2 MB. Some files have only names and line counts.',
                )}
              </p>
            )}
            {manifest.source === 'local' && (manifest.repositories ?? []).filter(x => x.sha).length > 0 && (
              <p className="cc-notice">
                {manifest.upload || activeEntry?.upload
                  ? L(
                      '差異由上傳的電腦用腳本從已提交的版本算好附上：',
                      "Computed by the uploader's script from committed versions: ",
                    )
                  : L(
                      '差異由送審電腦的腳本從已提交的版本算好附上：',
                      "Computed by the submitter's script from committed versions: ",
                    )}
                {(manifest.repositories ?? [])
                  .filter(x => x.sha)
                  .map(x => `${x.base ? shortSha(x.base) : L('第一個提交', 'root')} → ${shortSha(x.sha)}`)
                  .join('；')}
              </p>
            )}
            <ChangeViewer manifest={manifest} />
          </>
        )}
        {!isLoading && !manifest && !error && (
          <p className="muted small">{t('這次送審沒有附上差異內容。')}</p>
        )}
      </div>
    </Modal>
  );
}
