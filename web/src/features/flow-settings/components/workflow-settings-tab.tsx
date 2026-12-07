// 專案設定「流程」分頁：顯示模式、流程清單與步驟摘要（每張卡／一批一起上線、平行步驟、展開步驟說明）、開編輯器與程式庫設定
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../shared/api/api';
import { useParticipants } from '../../../shared/api/queries';
import { L, t } from '../../../shared/i18n';
import { confirmDialog } from '../../../shared/ui/confirm';
import { toast } from '../../../shared/ui/toast';
import { SYSTEM_ACTIONS, groupParallelSteps, stepScopeOf } from '../logic';
import { useWorkflowConfig } from '../queries';
import type { ProjectWorkflowConfig, WorkflowFlowConfig, WorkflowStepConfig } from '../types';
import { RepoEditorModal } from './repo-editor-modal';
import { WorkflowEditorModal } from './workflow-editor-modal';

const DONE_LABEL: Record<string, [string, string]> = {
  manual: ['手動標完成', 'Marked done'],
  reviewPassed: ['審查通過', 'Review passed'],
  acceptancePassed: ['驗收通過', 'Check passed'],
  testsPassed: ['測試通過', 'All tests pass'],
  shaReported: ['回報 SHA', 'Reports SHA'],
  releaseVerified: ['驗證上線', 'Live and version checked'],
  diffUploaded: ['比較已上傳（腳本）', 'Comparison uploaded (script)'],
};

const HINT_DAYS = 30;
const hintKey = (project: string) => `flow-legacy-hint:${project}`;
const hintHidden = (project: string) => {
  const at = Number(localStorage.getItem(hintKey(project)) || 0);
  return at > 0 && Date.now() - at < HINT_DAYS * 86_400_000;
};

// 舊版流程的專案：提示可以轉。轉換＝每條流程換成新版步驟（步驟編號不變，進行中的卡照舊走完）＋打開新版開關；不動資料庫結構
function LegacyFlowHint({ project, workflow }: { project: string; workflow: ProjectWorkflowConfig }) {
  const queryClient = useQueryClient();
  const [hidden, setHidden] = useState(() => hintHidden(project));
  const [busy, setBusy] = useState(false);
  if (hidden) return null;

  async function convert() {
    const ok = await confirmDialog({
      title: L('轉成新版流程？', 'Convert to the new workflow?'),
      message: (
        <ul className="small">
          <li>
            {L(
              '開發 → 開發；提交 → 提交（要人同意照舊）',
              'Develop → Develop; Commit → Commit (approval stays)',
            )}
          </li>
          <li>
            {L(
              '審查、驗收 → 步驟的檢查項目；推主分支＋部署 → 結束之後接部屬流程',
              'Review and acceptance → step checks; push + deploy → a deploy flow after this one',
            )}
          </li>
          <li>
            {L(
              '進行中的卡照舊版走完，新開的卡走新版',
              'Cards in progress finish on the old flow; new cards use the new one',
            )}
          </li>
        </ul>
      ),
      confirmText: L('轉成新版', 'Convert'),
      cancelText: t('取消'),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const base = `/api/projects/${encodeURIComponent(project)}`;
      const flows: WorkflowFlowConfig[] = [];
      for (const flow of workflow.flows) {
        if (flow.steps.some(s => s.version === 2)) {
          flows.push(flow);
          continue;
        }
        const copied = await api<{ flow: WorkflowFlowConfig }>(`${base}/workflow/copy-v2`, {
          method: 'POST',
          body: { flowId: flow.id },
        });
        flows.push({
          ...copied.flow,
          id: flow.id,
          name: flow.name,
          isDefault: flow.isDefault,
          cardTypes: flow.cardTypes,
          emergency: flow.emergency,
        });
      }
      const payload = { ...workflow, flows, baseRevision: workflow.revision } as Record<string, unknown>;
      for (const k of ['flowV2', 'textContext', 'canEditFlows', 'reviewCandidates']) delete payload[k];
      await api(`${base}/workflow`, { method: 'PUT', body: payload });
      await api(`${base}/flow-v2`, { method: 'PUT', body: { on: true } });
      await queryClient.invalidateQueries({ queryKey: ['workflow-config', project] });
      toast(L('已轉成新版流程', 'Converted to the new workflow'));
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flow-legacy-hint note warn" data-testid="flow-legacy-hint" role="note">
      <b>{L('這個專案還在用舊版流程', 'This project still uses the old workflow')}</b>
      <span className="muted small">
        {' '}
        {L(
          '舊版照常能編輯、能用；轉成新版後步驟可以掛條件、決策點和結束之後的流程。',
          'The old workflow keeps working. The new one adds step conditions, decisions and follow-up flows.',
        )}
      </span>
      <div className="row">
        <button
          type="button"
          className="btn small primary"
          data-flow-convert=""
          disabled={busy}
          onClick={() => void convert()}
        >
          {L('轉成新版…', 'Convert…')}
        </button>
        <button
          type="button"
          className="btn small"
          data-flow-hint-later=""
          onClick={() => {
            localStorage.setItem(hintKey(project), String(Date.now()));
            setHidden(true);
          }}
        >
          {L('先不要', 'Not now')}
        </button>
      </div>
    </div>
  );
}

export function WorkflowSettingsTab({
  project,
  projectName,
  canEdit,
}: {
  project: string;
  projectName: string;
  canEdit: boolean;
}) {
  const { data: workflow, isLoading, error } = useWorkflowConfig(project);
  const participants = useParticipants().data ?? [];
  const [editorOpen, setEditorOpen] = useState(false);
  const [repoOpen, setRepoOpen] = useState(false);
  const [openNotes, setOpenNotes] = useState<Record<string, boolean>>({});

  if (isLoading) return <p className="muted">{t('載入中…')}</p>;
  if (error) return <p className="error">{(error as Error).message}</p>;
  if (!workflow) return null;

  const editable = canEdit || (workflow.canEditFlows?.length ?? 0) > 0;

  const ownerName = (o: { kind: string; id?: string }) =>
    o.kind === 'role'
      ? `${L('角色 ', 'role ')}${o.id ?? ''}`
      : (participants.find(p => p.participantId === o.id)?.name ?? o.id ?? '');

  const ownersText = (step: WorkflowStepConfig) => {
    const list = step.assignees?.length ? step.assignees : [step.assignee];
    return `${L('負責：', 'Owner: ')}${list.map(ownerName).join(L('、', ' or '))}`;
  };

  return (
    <div className="settings-workflow stack" data-workflow-summary data-testid="workflow-settings-tab">
      {canEdit && !workflow.flowV2 && workflow.flows.length > 0 && (
        <LegacyFlowHint project={project} workflow={workflow} />
      )}
      <div className="row">
        {editable && (
          <button
            type="button"
            className="btn primary"
            data-settings-edit-workflow=""
            data-testid="workflow-edit-btn"
            onClick={() => setEditorOpen(true)}
          >
            {L('編輯流程', 'Edit workflow')}
          </button>
        )}
        {editable && (
          <button
            type="button"
            className="btn"
            data-testid="workflow-repos-btn"
            onClick={() => setRepoOpen(true)}
          >
            {L('程式庫設定', 'Repositories')}
          </button>
        )}
      </div>

      <details className="np-adv" data-testid="workflow-advanced">
        <summary>{L('進階', 'Advanced')}</summary>
        <dl className="dfields compact">
          <dt>{L('模式', 'Mode')}</dt>
          <dd>
            {workflow.mode === 'configured'
              ? L('照下面設定的流程', 'Follow the flow below')
              : L('AI 自己判斷', 'Let AI decide')}
          </dd>
          {workflow.revision !== undefined && (
            <>
              <dt>{L('版本', 'Revision')}</dt>
              <dd>v{workflow.revision}</dd>
            </>
          )}
        </dl>
      </details>

      <h3>{L('流程與步驟', 'Flows and steps')}</h3>
      {workflow.flows.length === 0 ? (
        <div className="empty-state" data-testid="workflow-empty">
          <p>
            {L(
              '流程決定一張卡從開始到結案要經過哪些步驟、由誰負責。',
              'A workflow sets the steps a card goes through from start to done, and who owns each one.',
            )}
          </p>
          {editable && (
            <button type="button" className="btn primary" onClick={() => setEditorOpen(true)}>
              {L('新增第一個流程', 'Add your first workflow')}
            </button>
          )}
        </div>
      ) : (
        workflow.flows.map(flow => {
          let seq = 0;
          return (
            <section key={flow.id} className="wf-flow-card">
              <h4>
                {flow.name} {flow.isDefault && <span className="pill-tag blue">{L('預設', 'Default')}</span>}
              </h4>
              {(['card', 'batch'] as const).map(scope => {
                const scoped = flow.steps.filter(s => stepScopeOf(s) === scope);
                if (!scoped.length) return null;
                const groups = groupParallelSteps(scoped);
                return (
                  <div key={scope}>
                    <h5 className="wf-sum-scope">
                      {scope === 'card' ? L('每張卡', 'Per card') : L('一批一起上線', 'Released together')}
                    </h5>
                    <ol className="settings-workflow-steps">
                      {groups.flatMap(peers =>
                        peers.map((step, idx) => {
                          seq += 1;
                          const isPar = peers.length > 1;
                          const done = step.completion && DONE_LABEL[step.completion];
                          const noteOpen = !!openNotes[step.id];
                          return (
                            <li
                              key={step.id}
                              className={isPar ? `par${idx === 0 ? ' par-first' : ''}` : ''}
                              data-wf-sum-step={step.id}
                            >
                              {isPar && idx === 0 && (
                                <span className="wf-par-label">{L('同時進行', 'In parallel')}</span>
                              )}
                              <div className="wf-sum-name">
                                <b>
                                  {seq} · {step.name}
                                </b>
                                {step.notes && (
                                  <button
                                    type="button"
                                    className="wf-tag notes"
                                    aria-expanded={noteOpen}
                                    onClick={() =>
                                      setOpenNotes(prev => ({ ...prev, [step.id]: !prev[step.id] }))
                                    }
                                  >
                                    📝 {L('看說明', 'Show notes')}
                                  </button>
                                )}
                              </div>
                              <div className="wf-sum-line">
                                <span>
                                  {step.completion === 'written'
                                    ? `「${step.completionText ?? ''}」`
                                    : done
                                      ? L(done[0], done[1])
                                      : (step.completion ?? '')}
                                </span>
                                {SYSTEM_ACTIONS.has(step.action) && (
                                  <span className="wf-tag sys">{L('系統步驟', 'System step')}</span>
                                )}
                                {step.approval?.required && (
                                  <span className="wf-tag approval">{L('要人同意', 'Needs approval')}</span>
                                )}
                              </div>
                              <div className="wf-sum-line muted">{ownersText(step)}</div>
                              {step.notes && noteOpen && (
                                <div className="wf-sum-notes">
                                  <div className="muted small">
                                    {L('步驟說明 · 人寫的說明，只當參考', 'Step notes · for reference only')}
                                  </div>
                                  <div>{step.notes}</div>
                                </div>
                              )}
                            </li>
                          );
                        }),
                      )}
                    </ol>
                  </div>
                );
              })}
            </section>
          );
        })
      )}

      {editorOpen && (
        <WorkflowEditorModal
          project={project}
          projectName={projectName}
          initialConfig={workflow}
          onClose={() => setEditorOpen(false)}
        />
      )}

      {repoOpen && (
        <RepoEditorModal
          project={project}
          projectName={projectName}
          workflow={workflow}
          onClose={() => setRepoOpen(false)}
        />
      )}
    </div>
  );
}
