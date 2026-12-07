// 流程設定查詢與寫入 hooks（流程定義、自動化連線／腳本／投遞紀錄、程式庫）
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/api';
import { keys } from '../../shared/api/keys';
import { toast } from '../../shared/ui/toast';
import type { ProjectWorkflowConfig, WorkflowRepoConfig } from './types';

export function useWorkflowConfig(project: string | null) {
  return useQuery({
    queryKey: ['workflow-config', project ?? ''] as const,
    queryFn: () => api<ProjectWorkflowConfig>(`/api/projects/${encodeURIComponent(project!)}/workflow`),
    enabled: !!project,
    staleTime: 30_000,
  });
}

export function useSaveWorkflowConfig(project: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ProjectWorkflowConfig) =>
      api<ProjectWorkflowConfig>(`/api/projects/${encodeURIComponent(project)}/workflow`, {
        method: 'PUT',
        body,
      }),
    onSuccess: data => {
      queryClient.setQueryData(['workflow-config', project], data);
      void queryClient.invalidateQueries({ queryKey: ['project-workflow', project] });
    },
    onError: (err: Error) => toast(err.message),
  });
}

// 跟舊版一樣分兩處存：名稱、連結、分支、主要存進專案程式庫（PUT /repo，讀取金鑰沒送＝照舊）；
// 差異來源、可傳內容、可推分支、可見範圍是流程設定（PUT /workflow），要等程式庫存好才認得新網址
const repoFlowKeys = (r: WorkflowRepoConfig) => ({
  url: r.url,
  canPushBranch: r.canPushBranch === true,
  diffSource: r.diffSource ?? 'none',
  allowContent: r.allowContent === true,
  visibility: r.visibility ?? 'local',
});

export function useSaveWorkflowRepos(project: string) {
  const queryClient = useQueryClient();
  const base = `/api/projects/${encodeURIComponent(project)}`;
  return useMutation({
    mutationFn: async ({
      items,
      workflow,
    }: {
      items: WorkflowRepoConfig[];
      workflow: ProjectWorkflowConfig;
    }) => {
      const primary = Math.max(
        items.findIndex(r => r.primary),
        0,
      );
      await api(`${base}/repo`, {
        method: 'PUT',
        body: {
          items: items.map((r, i) => ({
            name: r.name ?? '',
            url: r.url,
            branch: r.branch ?? '',
            primary: i === primary,
          })),
        },
      });
      // 流程裡沒記過、也沒改離預設值的程式庫不寫進去（伺服器對沒記的程式庫照舊版審查設定走）；同網址只記一筆
      const stored = (workflow.repositories ?? []).map(repoFlowKeys);
      const plain = JSON.stringify(repoFlowKeys({ url: '' }));
      const repositories = items
        .map(repoFlowKeys)
        .filter((r, i, all) => all.findIndex(x => x.url === r.url) === i)
        .filter(r => stored.some(x => x.url === r.url) || JSON.stringify({ ...r, url: '' }) !== plain);
      if (JSON.stringify(repositories) === JSON.stringify(stored)) return;
      const payload = { ...workflow, repositories, baseRevision: workflow.revision } as Record<
        string,
        unknown
      >;
      for (const k of ['flowV2', 'textContext', 'canEditFlows', 'reviewCandidates']) delete payload[k];
      await api(`${base}/workflow`, { method: 'PUT', body: payload });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['workflow-config', project] });
      void queryClient.invalidateQueries({ queryKey: keys.projects() });
    },
    onError: (err: Error) => toast(err.message),
  });
}
