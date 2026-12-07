// 程式庫設定彈窗（openRepoEditor：程式庫網址、分支、差異來源、推分支權限）
import { useState, type FormEvent } from 'react';
import { useProjects } from '../../../shared/api/queries';
import { L, t } from '../../../shared/i18n';
import { Modal } from '../../../shared/ui/modal';
import { Select } from '../../../shared/ui/select';
import { toast } from '../../../shared/ui/toast';
import { useSaveWorkflowRepos } from '../queries';
import type { ProjectWorkflowConfig, WorkflowRepoConfig } from '../types';

type ProjectRepos = {
  id: string;
  repo?: { url: string; branch?: string } | null;
  repositories?: { url: string; branch?: string; name?: string; primary?: boolean }[];
};

export function RepoEditorModal({
  project,
  projectName,
  workflow,
  onClose,
}: {
  project: string;
  projectName: string;
  workflow: ProjectWorkflowConfig;
  onClose: () => void;
}) {
  const projects = useProjects();
  const p = (projects.data?.items as ProjectRepos[] | undefined)?.find(x => x.id === project);
  if (!p) {
    return (
      <Modal title={`${L('程式庫設定', 'Repositories')} · ${projectName}`} size="form" onClose={onClose}>
        <p className={projects.error ? 'error' : 'muted'}>
          {projects.error ? (projects.error as Error).message : t('載入中…')}
        </p>
      </Modal>
    );
  }
  // 名稱、連結、分支、主要以專案程式庫為準（跟舊版 openRepoEditor 一樣）；流程裡記的審查設定依網址併進來，沒記的用舊版流程編輯器的預設
  const flowRepos = workflow.repositories ?? [];
  const initialRepos: WorkflowRepoConfig[] = (
    p.repositories || (p.repo ? [{ ...p.repo, name: '', primary: true }] : [])
  ).map(r => ({
    canPushBranch: false,
    diffSource: 'none',
    allowContent: false,
    visibility: 'local',
    ...flowRepos.find(x => x.url === r.url),
    url: r.url,
    branch: r.branch ?? '',
    name: r.name ?? '',
    primary: !!r.primary,
  }));
  return (
    <RepoEditorForm
      project={project}
      projectName={projectName}
      workflow={workflow}
      initialRepos={initialRepos}
      onClose={onClose}
    />
  );
}

function RepoEditorForm({
  project,
  projectName,
  workflow,
  initialRepos,
  onClose,
}: {
  project: string;
  projectName: string;
  workflow: ProjectWorkflowConfig;
  initialRepos: WorkflowRepoConfig[];
  onClose: () => void;
}) {
  const saveMutation = useSaveWorkflowRepos(project);
  const [repos, setRepos] = useState<WorkflowRepoConfig[]>(() =>
    initialRepos.length
      ? structuredClone(initialRepos)
      : [{ url: '', branch: 'main', name: '', primary: true, diffSource: 'local', allowContent: false }],
  );

  function updateRepo(index: number, patch: Partial<WorkflowRepoConfig>) {
    setRepos(prev => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function addRepo() {
    setRepos(prev => [
      ...prev,
      { url: '', branch: 'main', name: '', primary: false, diffSource: 'local', allowContent: false },
    ]);
  }

  function removeRepo(index: number) {
    setRepos(prev => {
      const next = prev.filter((_, i) => i !== index);
      // 移除的是主要程式庫就把主要交給下一個（跟舊版一樣），不然存檔會被擋「請選一個主要程式庫」
      return prev[index]?.primary && next.length
        ? next.map((r, i) => ({ ...r, primary: i === index % next.length }))
        : next;
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = repos
      .map(r => ({
        ...r,
        url: r.url.trim(),
        branch: (r.branch ?? '').trim(),
        name: (r.name ?? '').trim(),
      }))
      .filter(r => r.url);
    try {
      await saveMutation.mutateAsync({ items: cleaned, workflow });
    } catch {
      return; // onError 已顯示錯誤，彈窗留著讓人改
    }
    toast(t('已儲存程式庫設定'));
    onClose();
  }

  return (
    <Modal
      title={`${L('程式庫設定', 'Repositories')} · ${projectName}`}
      size="form"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('取消')}
          </button>
          <button
            type="submit"
            form="repo-editor-form"
            className="btn primary"
            disabled={saveMutation.isPending}
          >
            {saveMutation.isPending ? t('儲存中…') : t('儲存')}
          </button>
        </>
      }
    >
      <form
        id="repo-editor-form"
        className="stack"
        data-testid="repo-editor-modal"
        onSubmit={e => void handleSubmit(e)}
      >
        {repos.map((repo, idx) => (
          <fieldset key={idx} className="stack">
            <legend className="small">
              {L('程式庫', 'Repository')} #{idx + 1}
            </legend>
            <label>
              {L('顯示名稱', 'Name')}
              <input
                value={repo.name ?? ''}
                maxLength={40}
                placeholder={L('例如：開源版', 'e.g. Open source')}
                onChange={e => updateRepo(idx, { name: e.target.value })}
              />
            </label>
            <label>
              {L('Git 網址', 'Git URL')}
              <input
                required
                spellCheck={false}
                placeholder="https://github.com/org/repo"
                value={repo.url}
                onChange={e => updateRepo(idx, { url: e.target.value })}
              />
            </label>
            <div className="two-col">
              <label>
                {L('主分支', 'Default branch')}
                <input
                  value={repo.branch ?? ''}
                  placeholder="main"
                  onChange={e => updateRepo(idx, { branch: e.target.value })}
                />
              </label>
              <label>
                {L('差異來源', 'Diff source')}
                <Select
                  label={L('差異來源', 'Diff source')}
                  value={repo.diffSource ?? 'local'}
                  options={[
                    { value: 'local', label: L('本機腳本上傳', 'Local script'), keep: true },
                    { value: 'git', label: L('Git 遠端', 'Git host'), keep: true },
                    { value: 'none', label: L('不上傳', 'None'), keep: true },
                  ]}
                  onChange={v => updateRepo(idx, { diffSource: v as 'git' | 'local' | 'none' })}
                />
              </label>
            </div>
            <div className="row">
              <label className="chk small">
                <input
                  type="checkbox"
                  checked={!!repo.allowContent}
                  onChange={e => updateRepo(idx, { allowContent: e.target.checked })}
                />{' '}
                {L('可傳程式內容', 'Allow code content')}
              </label>
              <label className="chk small">
                <input
                  type="checkbox"
                  checked={!!repo.canPushBranch}
                  onChange={e => updateRepo(idx, { canPushBranch: e.target.checked })}
                />{' '}
                {L('可推工作分支', 'Can push branch')}
              </label>
              {repos.length > 1 && (
                <button type="button" className="btn small danger-outline" onClick={() => removeRepo(idx)}>
                  {t('移除')}
                </button>
              )}
            </div>
          </fieldset>
        ))}

        <div>
          <button type="button" className="btn small" onClick={addRepo}>
            {L('＋ 新增程式庫', '+ Add repository')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
