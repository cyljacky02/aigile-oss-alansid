import { FlowReportFiles } from './flow-report-files';
// 卡片抽屜內的流程進度條、步驟條件、決策點、暫停／跳轉／結案／改大小介入操作
import { useState, type FormEvent } from 'react';
import { ApiError } from '../../../shared/api/api';
import { NOTE_TYPE } from '../../../shared/cards';
import { L, t } from '../../../shared/i18n';
import { Modal } from '../../../shared/ui/modal';
import { Select } from '../../../shared/ui/select';
import { toast } from '../../../shared/ui/toast';
import { groupFlowColumns, shortSha } from '../logic';
import { useCardAction, useProjectWorkflow } from '../queries';
import type { CardDetail, FlowCondition, FlowStep } from '../types';
import { CardFlowQa, pendingAction } from './card-flow-qa';
import { FlowCondActions, condStateText, condTypeText } from './flow-cond-actions';
import {
  FlowAssignModal,
  FlowReasonModal,
  FlowReviseModal,
  FlowStepReportModal,
  type FlowReviseMode,
} from './card-flow-modals';

type FlowModalMode = 'pause' | 'close' | 'jump' | 'switch' | 'size' | null;

interface JudgeAct {
  label: string;
  result: 'pass' | 'fail';
  /** 要先寫原因（伺服器要求，或跟舊版一樣先問） */
  why: boolean;
  primary?: boolean;
}

// 檢查項目（type: judge）的按鈕，跟舊版 flowJudgeLine 一樣；都打 steps/:id/judge
function judgeActs(cond: FlowCondition): JudgeAct[] {
  const fail = { label: L('退回…', 'Send back…'), result: 'fail', why: true } as const;
  if (cond.mode === 'self')
    return [{ label: L('自己確認', 'Self-confirm'), result: 'pass', why: false, primary: true }];
  if (cond.mode === 'aiThenHuman' && cond.ai?.result === 'fail')
    return [
      { ...fail, label: L('同意 AI：不通過，退回…', 'Agree with AI: send back…'), primary: true },
      { label: L('我看過，算通過…', 'I checked it: pass…'), result: 'pass', why: true },
    ];
  if (cond.state === 'noJudge')
    return [{ label: L('算通過…', 'Pass…'), result: 'pass', why: true, primary: true }, fail];
  return [{ label: L('通過', 'Pass'), result: 'pass', why: !!cond.asOverride, primary: true }, fail];
}

function doerOf(step: FlowStep): { participantId?: string; name?: string } {
  return step.doer && typeof step.doer === 'object' ? step.doer : {};
}

function nameOf(v: FlowStep['doer'] | FlowStep['assignee']): string {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if ('names' in v && v.names?.length) return v.names.join('、');
  return ('name' in v && v.name) || ('role' in v && v.role) || '';
}

// 這一步現在輪到誰、狀態叫什麼（不露出 passed／waiting 這類原始字）
function stepTurn(step: FlowStep, meId: string): { mine: boolean; badge: string; who: string } {
  const conds = step.conditions ?? [];
  const approve = conds.some(
    c => ['approve', 'approval', 'protect'].includes(c.type) && (c.canDecide || c.canReportSha),
  );
  const give = conds.some(c => c.canReport || c.canReportSha);
  const judge = conds.some(c => c.canJudge);
  const choose = !!step.decision?.open && !!step.decision.canChoose;
  const reviewing = !!step.review?.reviewers?.some(r => r.participantId === meId && !r.result);
  const mine = approve || give || judge || choose || reviewing || !!step.canMark;
  const who =
    (step.decision?.open &&
      step.decision.who
        ?.map(p => p.name)
        .filter(Boolean)
        .join('、')) ||
    nameOf(step.doer) ||
    nameOf(step.assignee) ||
    step.assignees?.map(nameOf).join('、') ||
    '';
  let badge: string;
  if (step.decision?.open) badge = choose ? L('等你選', 'Your choice') : L('等人選', 'Waiting for a choice');
  else if (approve) badge = L('等你同意', 'Needs your approval');
  else if (reviewing || judge) badge = L('等你判定', 'Needs your call');
  else if (give) badge = L('輪到你交東西', 'Your turn to hand in');
  else if (mine) badge = L('輪到你', 'Your turn');
  else if (step.status === 'review') badge = L('審查中', 'In review');
  else badge = who ? L(`等 ${who}`, `Waiting for ${who}`) : L('等別人', 'Waiting for others');
  return { mine, badge, who };
}

export function CardFlowSection({
  card,
  meId,
  canEdit,
  onOpenChanges,
  onPickParent,
}: {
  card: CardDetail;
  meId: string;
  canEdit: boolean;
  onOpenChanges?: (roundId?: string) => void;
  onPickParent?: () => void;
}) {
  const action = useCardAction();
  const [modal, setModal] = useState<FlowModalMode>(null);
  const [reviseMode, setReviseMode] = useState<FlowReviseMode | null>(null);
  const [assignStep, setAssignStep] = useState<FlowStep | null>(null);
  const [judgeAsk, setJudgeAsk] = useState<{ step: FlowStep; cond: FlowCondition; act: JudgeAct } | null>(
    null,
  );
  const [reportTarget, setReportTarget] = useState<{
    stepId: string;
    conditionId: string;
    key: string;
    itemType?: string;
    label: string;
  } | null>(null);
  const [reason, setReason] = useState('');
  const [showNotRun, setShowNotRun] = useState(false);
  const [closeError, setCloseError] = useState('');
  const [closeResult, setCloseResult] = useState<'done' | 'dropped'>('done');
  const [jumpStepId, setJumpStepId] = useState('');
  const [switchFlowId, setSwitchFlowId] = useState('');
  const [switchStepId, setSwitchStepId] = useState('');
  const [sizeVal, setSizeVal] = useState<'major' | 'minor'>(card.workflow?.flowV2?.size?.size ?? 'major');
  const [touchesDb, setTouchesDb] = useState(!!card.workflow?.flowV2?.size?.touchesDb);

  const projectWorkflow = useProjectWorkflow(modal === 'switch' ? card.project : null);

  const w = card.workflow;
  if (!w || card.type === '決策' || card.type === NOTE_TYPE) return null;

  if (w.manual) {
    return (
      <section className="flow-bar none" data-flow data-testid="card-flow-manual">
        <b>{L('不走流程', 'No workflow')}</b>
        <span className="muted small">
          {' · '}
          {L('狀態由人或負責的 AI 改', 'A person or the assigned AI can change the status')}
        </span>
        {w.canAttach && (
          <button type="button" className="btn small" onClick={() => setModal('switch')}>
            {L('掛上流程…', 'Attach workflow…')}
          </button>
        )}
      </section>
    );
  }

  if (!w.flowId) {
    return (
      <div className="flow-bar none muted small" data-flow>
        {L('這張卡沒套流程，照 AI 自己判斷', 'No workflow applies to this card; the AI decides')}
      </div>
    );
  }

  const allSteps = w.steps ?? [];
  const cardSteps = allSteps.filter(s => s.scope !== 'batch');
  const batchSteps = allSteps.filter(s => s.scope === 'batch');
  // 只畫這張卡實際走的路；沒走的分支收成一顆「沒走的路線 N 步」，點開才看
  const notRunSteps = cardSteps.filter(step => step.status === 'notRun');
  const cols = groupFlowColumns(showNotRun ? cardSteps : cardSteps.filter(step => step.status !== 'notRun'));
  const paused = w.flowV2?.paused;
  const closedCard = card.status === '已完成' || card.status === '已封存';
  const handClosed = closedCard ? w.flowV2?.closedByHand : null;
  // 舊資料的上一階段／下一階段連結：上游改版、改判、選怎麼處理（跟舊版 flowRevise 同一組 API）
  const stage = w.stage;
  const stageTo = stage?.to;
  const kindText = (k?: string) =>
    k === 'text' ? L('只改文字', 'Wording only') : L('內容有改', 'Content changed');

  const switchFlows =
    projectWorkflow.data?.flows?.filter(flow => flow.steps?.some(step => step.version === 2)) ?? [];
  const switchFlow =
    switchFlows.find(flow => flow.id === switchFlowId) ??
    switchFlows.find(flow => flow.id === w.flowId) ??
    switchFlows.find(flow => flow.isDefault) ??
    switchFlows[0];
  const currentStep = allSteps.find(step => ['ready', 'review', 'stuck'].includes(step.status));
  const switchSteps = switchFlow?.steps ?? [];
  const switchStep =
    switchSteps.find(step => step.id === switchStepId) ??
    switchSteps.find(step => step.id === currentStep?.stepId) ??
    switchSteps.find(step => step.name === currentStep?.name) ??
    switchSteps[0];

  async function runStep(stepId: string, path: string, body?: Record<string, unknown>, okMsg?: string) {
    await action.mutateAsync({
      cardId: card.cardId,
      path: `steps/${encodeURIComponent(stepId)}/${path}`,
      body,
    });
    if (okMsg) toast(okMsg);
  }

  async function handleModalSubmit(e: FormEvent) {
    e.preventDefault();
    if (modal === 'pause') {
      await action.mutateAsync({
        cardId: card.cardId,
        path: 'flow-pause',
        body: { paused: true, reason: reason.trim() },
      });
      toast(t('已暫停流程'));
    } else if (modal === 'close') {
      setCloseError('');
      try {
        await action.mutateAsync({
          cardId: card.cardId,
          path: 'flow-jump',
          body: { stepId: '__close__', result: closeResult, reason: reason.trim() },
        });
      } catch (err) {
        setCloseError(
          err instanceof ApiError && err.status === 404
            ? L(
                '無法結案：找不到卡片或結案功能，請重新整理後再試。',
                'Could not close the card. The card or close action was not found. Refresh and try again.',
              )
            : (err as Error).message,
        );
        return;
      }
      toast(t('已結案'));
    } else if (modal === 'jump' && jumpStepId) {
      await action.mutateAsync({
        cardId: card.cardId,
        path: 'flow-jump',
        body: { stepId: jumpStepId, reason: reason.trim() },
      });
      toast(t('已跳轉流程步驟'));
    } else if (modal === 'switch') {
      if (!switchFlow || !switchStep || !projectWorkflow.data) return;
      await action.mutateAsync({
        cardId: card.cardId,
        path: 'flow-version',
        body: { flowId: switchFlow.id, revision: projectWorkflow.data.revision, fromStepId: switchStep.id },
      });
      toast(t('已切換流程'));
    } else if (modal === 'size') {
      await action.mutateAsync({
        cardId: card.cardId,
        path: 'size',
        method: 'PUT',
        body: { size: sizeVal, touchesDb, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      });
      toast(t('已更新卡片大小'));
    }
    setReason('');
    setModal(null);
  }

  const renderStepNode = (s: FlowStep) => (
    <div
      key={s.stepId}
      className={`flow-step ${s.status}${s.status === 'ready' && s.builtin?.state === 'stale' ? ' warn' : ''}`}
      title={`${s.name}${s.reason ? `：${s.reason}` : ''}`}
    >
      <span className="flow-cell" />
      <span className="flow-lbl">{s.name}</span>
    </div>
  );

  const activeSteps = allSteps.filter(s => ['ready', 'review', 'stuck'].includes(s.status));

  return (
    <div className="flow-section-wrap" data-testid="card-flow-section">
      {paused && (
        <div className="flow-pause-banner" data-flow-paused>
          <div className="flow-pause-head">
            <b>⏸ {L('已暫停', 'Paused')}</b>
            <span className="muted small">{paused.by?.name || ''}</span>
          </div>
          {paused.reason && (
            <p className="small">
              {L('原因：', 'Reason: ')}
              {paused.reason}
            </p>
          )}
          <div className="flow-stepbox-acts">
            <button
              type="button"
              className="btn small primary"
              disabled={action.isPending}
              onClick={() =>
                void action
                  .mutateAsync({ cardId: card.cardId, path: 'flow-pause', body: { paused: false } })
                  .then(() => {
                    toast(t('已恢復流程'));
                  })
              }
            >
              {L('繼續', 'Resume')}
            </button>
            <button type="button" className="btn small" onClick={() => setModal('jump')}>
              {L('跳到某一步…', 'Jump to a step…')}
            </button>
          </div>
        </div>
      )}

      {handClosed && (
        <div className="flow-pause-banner" data-flow-hand-closed>
          <div className="flow-pause-head">
            <b>
              ✓{' '}
              {handClosed.result === 'dropped'
                ? L('人工結案：不做了', 'Closed by hand: dropped')
                : L('人工結案：已完成', 'Closed by hand: done')}
            </b>
            <span className="muted small">{handClosed.by?.name || ''}</span>
          </div>
          {handClosed.reason && <p className="small">{handClosed.reason}</p>}
        </div>
      )}

      <div className="flow-bar" data-flow>
        {w.flowV2?.upgradedFromCollection && (
          <div className="flow-newer small" data-flow-collection-upgraded="">
            <span>
              {L(
                '這張卡已改成一般流程卡，升級自「收集中」，現在可直接進行下一步或跳步。',
                'This card has been upgraded from Collecting to a regular card and can proceed or jump directly.',
              )}
            </span>{' '}
            <button
              type="button"
              className="btn small"
              disabled={action.isPending}
              onClick={() => void action.mutateAsync({ cardId: card.cardId, path: 'collection-upgrade-ack' })}
            >
              {L('知道了', 'Got it')}
            </button>
          </div>
        )}
        <div className="flow-head small">
          <b>{L('流程', 'Workflow')}</b> <span>{w.flowName || ''}</span>{' '}
          <span className="muted">v{w.flowV2?.revision || w.revision}</span>
          {w.flowV2?.size && (
            <>
              <span className="wf-tag sys" data-flow-size>
                {w.flowV2.size.size === 'minor' ? L('小改', 'Small change') : L('大改', 'Big change')}
                {w.flowV2.size.touchesDb ? L('・有動資料庫', ', changes DB') : ''}
              </span>
              {canEdit && (
                <button
                  type="button"
                  className="link small"
                  onClick={() => {
                    setSizeVal(w.flowV2?.size?.size ?? 'major');
                    setTouchesDb(!!w.flowV2?.size?.touchesDb);
                    setModal('size');
                  }}
                >
                  {L('改', 'Change')}
                </button>
              )}
            </>
          )}
          {w.flowV2?.canIntervene && (
            <div className="flow-menu-wrap row">
              <button type="button" className="btn small" onClick={() => setModal('switch')}>
                {L('換流程', 'Switch')}
              </button>
              {!closedCard && !paused && (
                <button type="button" className="btn small" onClick={() => setModal('pause')}>
                  {L('暫停', 'Pause')}
                </button>
              )}
              <button type="button" className="btn small" onClick={() => setModal('jump')}>
                {L('跳步', 'Jump')}
              </button>
              {!closedCard && (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    setCloseError('');
                    setModal('close');
                  }}
                >
                  {L('結案', 'Close')}
                </button>
              )}
            </div>
          )}
        </div>

        {stage && (stageTo?.canRevise || stageTo?.revision?.canRejudge || stage.revision) && (
          <div className="flow-stage small" data-flow-stage>
            {stage.revision && (
              <div className={`flow-stage-box${stage.revision.pending ? ' warn' : ''}`} data-flow-revision>
                <b>
                  {L('上游改版 ', 'Upstream change ')}v{stage.revision.n} → v{stage.revision.n + 1}（
                  {kindText(stage.revision.kind)}）
                </b>
                <div>
                  <span className="muted">
                    {stage.revision.cardId} · {stage.revision.by}
                    {L('：', ': ')}
                  </span>
                  {stage.revision.note}
                </div>
                {stage.revision.pending && (
                  <div className="muted">
                    {L(
                      '這張卡暫停：選好之前不能標完成、交東西、提交。',
                      'Paused until someone decides: no steps can be completed.',
                    )}
                  </div>
                )}
                {stage.revision.pending && stage.revision.canChoose && (
                  <div className="flow-stepbox-acts">
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => setReviseMode('revise-choice')}
                    >
                      {L('選怎麼處理…', 'Decide…')}
                    </button>
                  </div>
                )}
              </div>
            )}
            {stageTo && (stageTo.canRevise || stageTo.revision?.canRejudge) && (
              <div className="flow-stage-box" data-flow-stage-to>
                {stageTo.revision && (
                  <div className="muted">
                    {L('最近一次改版 ', 'Last change ')}v{stageTo.revision.n + 1}（
                    {kindText(stageTo.revision.kind)}）{L('：', ': ')}
                    {stageTo.revision.note}
                  </div>
                )}
                <div className="flow-stepbox-acts">
                  {stageTo.canRevise && (
                    <button type="button" className="btn small" onClick={() => setReviseMode('revise')}>
                      {L('上游改版…', 'Announce a change…')}
                    </button>
                  )}
                  {stageTo.revision?.canRejudge && (
                    <button type="button" className="btn small" onClick={() => setReviseMode('revise-kind')}>
                      {L('改判…', 'Reclassify…')}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <ol className="flow-steps" style={{ ['--flow-n' as string]: cols.length }}>
          {cols.map((col, idx) =>
            col.length > 1 ? (
              <li key={idx} className="flow-col flow-par" data-flow-par>
                {col.map(renderStepNode)}
              </li>
            ) : (
              <li key={col[0].stepId} className={`flow-step ${col[0].status}`}>
                <span className="flow-cell" />
                <span className="flow-lbl">{col[0].name}</span>
              </li>
            ),
          )}
        </ol>
        {notRunSteps.length > 0 && (
          <button
            type="button"
            className="flow-notrun-toggle small"
            data-flow-notrun
            aria-expanded={showNotRun}
            onClick={() => setShowNotRun(v => !v)}
          >
            {showNotRun
              ? L('收起沒走的路線', 'Hide unused routes')
              : L(
                  `沒走的路線 ${notRunSteps.length} 步 展開 ▸`,
                  `${notRunSteps.length} unused steps · show ▸`,
                )}
          </button>
        )}

        {activeSteps.map(step => {
          const turn = stepTurn(step, meId);
          return (
            <div
              key={step.stepId}
              className={`flow-stepbox small ${turn.mine ? 'mine' : 'others'}`}
              data-flow-stepbox={step.stepId}
              data-turn={turn.mine ? 'me' : 'other'}
            >
              <div className="flow-stepbox-h">
                <b>{step.name}</b>
                <span className="flow-turn-badge" data-flow-badge>
                  {turn.badge}
                </span>
                {turn.who && (
                  <span className="flow-turn-who muted">
                    {L('輪到：', 'Turn: ')}
                    <b>{turn.mine ? L('你', 'You') : turn.who}</b>
                  </span>
                )}
                {step.notes && <span className="muted">{step.notes}</span>}
              </div>

              {card.project &&
                allSteps
                  .filter(previous => step.dependsOn?.includes(previous.stepId))
                  .map(previous => {
                    const docs = (previous.conditions ?? []).flatMap(cond =>
                      (cond.reported ?? []).flatMap(report => report.docs ?? []),
                    );
                    return (
                      docs.length > 0 && (
                        <div key={previous.stepId} className="flow-prev-docs">
                          <div className="muted small">
                            {L(`「${previous.name}」交的`, `From “${previous.name}”`)}
                          </div>
                          <FlowReportFiles project={card.project} docs={docs} />
                        </div>
                      )
                    );
                  })}

              {step.builtin?.uploaded && (
                <div className="flow-builtin ok small">
                  <b>✓ {L('比較已上傳', 'Comparison uploaded')}</b>{' '}
                  <code>{shortSha(step.builtin.uploaded.version)}</code>
                  {onOpenChanges && (
                    <button
                      type="button"
                      className="link small"
                      onClick={() => onOpenChanges(step.builtin?.uploaded?.roundId)}
                    >
                      {L('看比較 ›', 'View comparison ›')}
                    </button>
                  )}
                </div>
              )}

              {step.decision?.open && step.decision.options && (
                <div className="flow-stepbox-acts">
                  <span>{step.decision.question || step.name}</span>
                  {step.decision.canChoose &&
                    step.decision.options.map(opt => (
                      <button
                        key={opt.label}
                        type="button"
                        className="btn small primary"
                        disabled={action.isPending}
                        onClick={() =>
                          void runStep(
                            step.stepId,
                            'choose',
                            { optionId: opt.id || opt.label },
                            t('已選擇「{label}」', { label: opt.label }),
                          )
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                </div>
              )}

              {step.conditions?.map(cond => (
                <div key={cond.id} className="flow-cond">
                  <span>
                    {condTypeText(cond.type)}：
                    {cond.text || cond.items?.map(i => i.label || i.key).join('、')} (
                    {condStateText(cond.state)})
                  </span>
                  {cond.canReportSha && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() =>
                        setReportTarget({
                          stepId: step.stepId,
                          conditionId: cond.id,
                          key: 'sha',
                          label: L('版本 SHA', 'Version SHA'),
                        })
                      }
                    >
                      {L('交版本…', 'Report version…')}
                    </button>
                  )}
                  {cond.type === 'protect' && cond.canDecide && !!cond.choices?.length && (
                    <button
                      type="button"
                      className="btn small primary"
                      disabled={!cond.sha || action.isPending}
                      onClick={() =>
                        action.mutate({
                          cardId: card.cardId,
                          path: `steps/${encodeURIComponent(step.stepId)}/protect`,
                          body: { choice: 'approve', sha: cond.sha },
                        })
                      }
                    >
                      {cond.sha
                        ? L(
                            `同意 ${step.name} ${shortSha(cond.sha)}`,
                            `Approve ${step.name} ${shortSha(cond.sha)}`,
                          )
                        : L(`同意 ${step.name}（還沒交版本）`, `Approve ${step.name} (no version yet)`)}
                    </button>
                  )}
                  <FlowCondActions card={card} step={step} cond={cond} meId={meId} />
                  {cond.canReport && cond.items?.length ? (
                    <div className="flow-stepbox-acts">
                      {cond.items
                        .filter(item => item.key !== 'diff')
                        .map(item => (
                          <button
                            key={item.ref || item.key}
                            type="button"
                            className="btn small"
                            onClick={() =>
                              setReportTarget({
                                stepId: step.stepId,
                                conditionId: cond.id,
                                key: item.ref || item.key,
                                itemType: item.key,
                                label: item.label || item.key,
                              })
                            }
                          >
                            {L('回報', 'Report')} {item.label || item.key}
                          </button>
                        ))}
                    </div>
                  ) : null}
                  {card.project &&
                    (cond.reported ?? []).map(report =>
                      report.docs?.length ? (
                        <FlowReportFiles
                          key={report.ref || report.key}
                          project={card.project}
                          docs={report.docs}
                        />
                      ) : null,
                    )}
                  {cond.canJudge && cond.type === 'judge' && (
                    <div className="flow-stepbox-acts">
                      {judgeActs(cond).map(act => (
                        <button
                          key={act.label}
                          type="button"
                          className={`btn small${act.primary ? ' primary' : ''}`}
                          disabled={action.isPending}
                          onClick={() =>
                            act.why
                              ? setJudgeAsk({ step, cond, act })
                              : void runStep(
                                  step.stepId,
                                  'judge',
                                  { conditionId: cond.id, result: act.result },
                                  t('已判定通過'),
                                )
                          }
                        >
                          {act.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {(step.actions ?? [])
                .filter(act => act.state !== 'done')
                .slice(0, 1)
                .map(act => (
                  <CardFlowQa key={act.id} cardId={card.cardId} action={act} />
                ))}

              {step.canMark && canEdit && (
                <div className="flow-stepbox-acts">
                  {!pendingAction(step.actions) && (
                    <button
                      type="button"
                      className="btn small primary"
                      disabled={action.isPending}
                      onClick={() => {
                        const sha = step.conditions?.find(cond => cond.type === 'protect')?.sha;
                        action.mutate(
                          {
                            cardId: card.cardId,
                            path: 'steps',
                            body: {
                              stepId: step.stepId,
                              status: 'done',
                              ...(sha ? { sha } : {}),
                            },
                          },
                          {
                            onSuccess: res => {
                              toast(t('步驟已標完成'));
                              const r = res as unknown as {
                                flowV2?: { state?: { pickParent?: boolean } };
                                workflow?: CardDetail['workflow'];
                              };
                              if (r?.flowV2?.state?.pickParent || r?.workflow?.flowV2?.state?.pickParent) {
                                onPickParent?.();
                              }
                            },
                          },
                        );
                      }}
                    >
                      {L('標完成', 'Mark done')}
                    </button>
                  )}
                  {step.canAssign && (
                    <button type="button" className="btn small" onClick={() => setAssignStep(step)}>
                      {L('改派', 'Reassign')}
                    </button>
                  )}
                </div>
              )}

              {step.review &&
                step.status === 'review' &&
                (step.review.reviewers ?? []).some(r => r.participantId === meId && !r.result) && (
                  <div className="flow-stepbox-acts flow-rv-acts">
                    <button
                      type="button"
                      className="btn small primary"
                      disabled={action.isPending}
                      onClick={() =>
                        void action
                          .mutateAsync({
                            cardId: card.cardId,
                            path: 'review',
                            body: { result: 'pass', comment: '' },
                          })
                          .then(() => toast(t('審查通過')))
                      }
                    >
                      {L('通過', 'Pass')}
                    </button>
                  </div>
                )}
            </div>
          );
        })}

        {batchSteps.length > 0 && (
          <p className="small flow-batch muted" data-flow-batch>
            {L('一批一起上線：', 'Released together: ')}
            {batchSteps.map(s => `${s.name}${s.status === 'done' ? ' ✓' : ''}`).join(' → ')}
          </p>
        )}
        {!!w.removed?.length && (
          <div className="small flow-skips flow-removed">
            <b>{L('流程已拿掉（之前的紀錄）', 'Removed from the workflow (earlier record)')}</b>
            <ul>
              {w.removed.map(step => (
                <li key={step.stepId ?? step.name}>
                  {step.name}
                  {'：'}
                  {step.status === 'skipped' ? L('已跳過', 'skipped') : L('已完成', 'done')}
                  {step.reason && `（${step.reason}）`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {modal && (
        <Modal
          title={
            modal === 'pause'
              ? L('暫停這張卡', 'Pause this card')
              : modal === 'close'
                ? L('直接結案', 'Close now')
                : modal === 'jump'
                  ? L('跳到某一步', 'Jump to a step')
                  : modal === 'size'
                    ? L('改卡片大小', 'Change card size')
                    : L('換流程', 'Switch workflow')
          }
          size="narrow"
          onClose={() => setModal(null)}
          foot={
            <>
              <button type="button" className="btn" onClick={() => setModal(null)}>
                {t('取消')}
              </button>
              <button
                type="submit"
                form="flow-intervene-form"
                className="btn primary"
                disabled={action.isPending}
              >
                {t('確定')}
              </button>
            </>
          }
        >
          <form id="flow-intervene-form" className="stack" onSubmit={e => void handleModalSubmit(e)}>
            {modal === 'close' && closeError && (
              <p role="alert" className="error">
                {closeError}
              </p>
            )}
            {modal === 'close' && (
              <label>
                {t('結案結果')}
                <Select
                  label={t('結案結果')}
                  value={closeResult}
                  options={[
                    { value: 'done', label: '已完成' },
                    { value: 'dropped', label: '不做了' },
                  ]}
                  onChange={v => setCloseResult(v as 'done' | 'dropped')}
                />
              </label>
            )}
            {modal === 'jump' && (
              <label>
                {t('跳到步驟')}
                <Select
                  label={t('跳到步驟')}
                  value={jumpStepId}
                  options={[
                    { value: '', label: '請選擇步驟' },
                    ...(
                      w.flowV2?.jumpSteps ??
                      w.steps.map(step => ({ id: step.stepId, name: step.name, otherBranch: false }))
                    ).map(s => ({
                      value: s.id,
                      label: s.otherBranch ? s.name + L('（另一條分支）', ' (another branch)') : s.name,
                      keep: true,
                    })),
                  ]}
                  onChange={setJumpStepId}
                />
              </label>
            )}
            {modal === 'switch' && (
              <>
                <label>
                  {L('換成哪一條', 'Workflow')}
                  <Select
                    label={L('換成哪一條', 'Workflow')}
                    value={switchFlow?.id ?? ''}
                    options={switchFlows.map(flow => ({ value: flow.id, label: flow.name, keep: true }))}
                    onChange={id => {
                      setSwitchFlowId(id);
                      setSwitchStepId('');
                    }}
                  />
                </label>
                <label>
                  {L('從哪一步開始', 'Start from')}
                  <Select
                    label={L('從哪一步開始', 'Start from')}
                    value={switchStep?.id ?? ''}
                    options={switchSteps.map(step => ({ value: step.id, label: step.name, keep: true }))}
                    onChange={setSwitchStepId}
                  />
                </label>
              </>
            )}
            {modal === 'size' && (
              <>
                <label className="small flow-chk">
                  <input
                    type="radio"
                    name="size"
                    value="major"
                    checked={sizeVal !== 'minor'}
                    onChange={() => setSizeVal('major')}
                  />
                  <span>{L('大改', 'Big change')}</span>
                </label>
                <label className="small flow-chk">
                  <input
                    type="radio"
                    name="size"
                    value="minor"
                    checked={sizeVal === 'minor'}
                    onChange={() => setSizeVal('minor')}
                  />
                  <span>{L('小改', 'Small change')}</span>
                </label>
                <label className="small flow-chk">
                  <input type="checkbox" checked={touchesDb} onChange={e => setTouchesDb(e.target.checked)} />
                  <span>{L('有動資料庫', 'Changes database')}</span>
                </label>
              </>
            )}
            {modal !== 'switch' && (
              <label>
                {t('原因')}
                <textarea
                  rows={2}
                  required={modal === 'pause' || modal === 'close' || modal === 'jump'}
                  maxLength={500}
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                />
              </label>
            )}
          </form>
        </Modal>
      )}
      {reviseMode && (
        <FlowReviseModal
          card={card}
          mode={reviseMode}
          currentKind={stageTo?.revision?.kind}
          onClose={() => setReviseMode(null)}
        />
      )}
      {assignStep && (
        <FlowAssignModal
          card={card}
          stepId={assignStep.stepId}
          stepName={assignStep.name}
          doerId={doerOf(assignStep).participantId}
          doerName={doerOf(assignStep).name}
          onClose={() => setAssignStep(null)}
        />
      )}
      {judgeAsk && (
        <FlowReasonModal
          title={
            judgeAsk.act.result === 'fail'
              ? L('不符合：', 'Fail: ') + (judgeAsk.cond.text || judgeAsk.step.name)
              : L('算通過：', 'Pass: ') + (judgeAsk.cond.text || judgeAsk.step.name)
          }
          label={
            judgeAsk.act.result === 'fail'
              ? L('原因（給重做的人看，必填）', 'Reason (required)')
              : L('為什麼算通過（必填）', 'Why it passes (required)')
          }
          okText={judgeAsk.act.result === 'fail' ? L('退回', 'Send back') : L('算通過', 'Pass')}
          initial={
            judgeAsk.act.result === 'fail' && judgeAsk.cond.ai?.result === 'fail'
              ? judgeAsk.cond.ai.reason
              : ''
          }
          pending={action.isPending}
          onSubmit={reason =>
            runStep(
              judgeAsk.step.stepId,
              'judge',
              { conditionId: judgeAsk.cond.id, result: judgeAsk.act.result, reason },
              judgeAsk.act.result === 'fail' ? t('已退回') : t('已判定通過'),
            )
          }
          onClose={() => setJudgeAsk(null)}
        />
      )}
      {reportTarget && (
        <FlowStepReportModal
          card={card}
          stepId={reportTarget.stepId}
          conditionId={reportTarget.conditionId}
          itemKey={reportTarget.key}
          itemType={reportTarget.itemType}
          itemLabel={reportTarget.label}
          onClose={() => setReportTarget(null)}
        />
      )}
    </div>
  );
}
