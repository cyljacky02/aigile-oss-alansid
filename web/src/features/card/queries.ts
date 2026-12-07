// 看板乙查詢與寫入 hooks（卡片詳情、編輯、決策、交接、關聯、流程步驟、審查、範本）
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/api';
import { keys } from '../../shared/api/keys';
import { syncCardsIncremental, upsertCardInCache } from '../../shared/cards';
import type { NotesBundle } from '../../shared/todo';
import { toast } from '../../shared/ui/toast';
import { isCardView } from './logic';
import type {
  CardDetail,
  CardTemplate,
  ChangeManifest,
  ProjectWorkflowSummary,
  ReviewSettingsResponse,
} from './types';

export function useCardDetail(cardId: string | null) {
  return useQuery({
    queryKey: keys.cardDetail(cardId ?? ''),
    queryFn: () => api<CardDetail>(`/api/cards/${encodeURIComponent(cardId!)}`),
    enabled: !!cardId,
    staleTime: 10_000,
  });
}

export function useProjectCardTemplates(project: string | null) {
  return useQuery({
    queryKey: ['card-templates', project ?? ''] as const,
    queryFn: () =>
      api<{ templates: CardTemplate[]; canEdit?: boolean }>(
        `/api/projects/${encodeURIComponent(project!)}/card-templates`,
      ),
    enabled: !!project,
    staleTime: 30_000,
  });
}

export function useProjectWorkflow(project: string | null) {
  return useQuery({
    queryKey: ['project-workflow', project ?? ''] as const,
    queryFn: () => api<ProjectWorkflowSummary>(`/api/projects/${encodeURIComponent(project!)}/workflow`),
    enabled: !!project,
    staleTime: 30_000,
  });
}

export function useReviewSettings(project: string | null) {
  return useQuery({
    queryKey: ['review-settings', project ?? ''] as const,
    queryFn: () =>
      api<ReviewSettingsResponse>(`/api/projects/${encodeURIComponent(project!)}/review-settings`),
    enabled: !!project,
    staleTime: 30_000,
  });
}

export function useReviewChangesManifest(cardId: string | null, roundId: string | null) {
  return useQuery({
    queryKey: ['review-changes', cardId ?? '', roundId ?? ''] as const,
    queryFn: () =>
      api<{ manifest: ChangeManifest | null }>(
        `/api/cards/${encodeURIComponent(cardId!)}/review-changes/${encodeURIComponent(roundId!)}`,
      ),
    enabled: !!cardId && !!roundId,
    staleTime: 60_000,
  });
}

/** 寫入單張卡後的統一同步：更新快取＋詳情失效 */
export function useCardMutation<TArgs, TRes = CardDetail>(
  fn: (args: TArgs) => Promise<TRes>,
  options: {
    getCardId?: (args: TArgs, res: TRes) => string | undefined;
    keepLinks?: boolean;
    onSuccess?: (res: TRes, args: TArgs) => void;
  } = {},
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (res, args) => {
      if (isCardView(res)) {
        upsertCardInCache(queryClient, res as unknown as CardDetail, { keepLinks: options.keepLinks });
      }
      const cid = options.getCardId?.(args, res);
      if (cid) {
        void queryClient.invalidateQueries({ queryKey: keys.cardDetail(cid) });
      }
      void syncCardsIncremental(queryClient);
      options.onSuccess?.(res, args);
    },
    onError: (err: Error) => toast(err.message),
  });
}

export function useCreateCard() {
  return useCardMutation((body: Record<string, unknown>) =>
    api<CardDetail>('/api/cards', { method: 'POST', body }),
  );
}

/** 「編輯後採用」：把改過的內容交給建議的 apply */
export function useApplySuggestion() {
  const client = useQueryClient();
  const mutation = useCardMutation(({ id, body }: { id: string; body: Record<string, unknown> }) =>
    api<CardDetail>(`/api/suggestions/${encodeURIComponent(id)}/apply`, { method: 'POST', body }),
  );
  return {
    ...mutation,
    apply: async (id: string, body: Record<string, unknown>) => {
      try {
        return await mutation.mutateAsync({ id, body });
      } finally {
        await client.invalidateQueries({ queryKey: keys.suggestions() });
      }
    },
  };
}

export function usePatchCard() {
  return useCardMutation(
    ({ cardId, body }: { cardId: string; body: Record<string, unknown> }) =>
      api<CardDetail>(`/api/cards/${encodeURIComponent(cardId)}`, { method: 'PATCH', body }),
    { getCardId: args => args.cardId, keepLinks: true },
  );
}

/** 在卡上選完、按完、勾完那一步，收件匣裡指向這張卡的「輪到你…」通知就自動標已處理（舊版 autoAckCardFlowNotes） */
function ackFlowNotices(queryClient: QueryClient, cardId: string) {
  const notices = queryClient.getQueryData<NotesBundle>(keys.notifications())?.notices ?? [];
  const ids = notices.filter(n => n.flowAction && n.cardIds?.includes(cardId)).map(n => n.notificationId);
  if (!ids.length) return;
  const gone = new Set(ids);
  queryClient.setQueryData<NotesBundle>(keys.notifications(), old =>
    old ? { ...old, notices: old.notices.filter(n => !gone.has(n.notificationId)) } : old,
  );
  void api('/api/notifications/ack', { method: 'POST', body: { notificationIds: ids } })
    .catch(() => {})
    .finally(() => void queryClient.invalidateQueries({ queryKey: keys.notifications() }));
}

export function useCardAction() {
  const queryClient = useQueryClient();
  return useCardMutation(
    ({
      cardId,
      path,
      body,
      method,
    }: {
      cardId: string;
      path: string;
      body?: Record<string, unknown>;
      method?: 'POST' | 'PUT';
    }) =>
      api<CardDetail>(`/api/cards/${encodeURIComponent(cardId)}/${path}`, {
        method: method ?? 'POST',
        body: body ?? {},
      }),
    {
      getCardId: args => args.cardId,
      keepLinks: true,
      onSuccess: (_res, args) => {
        if (args.path.startsWith('steps/')) ackFlowNotices(queryClient, args.cardId);
        if (args.path === 'flow-jump' && args.body?.stepId === '__close__') {
          void queryClient.invalidateQueries({ queryKey: keys.team() });
          void queryClient.invalidateQueries({ queryKey: keys.notifications() });
        }
      },
    },
  );
}

export function usePostMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api('/api/messages', { method: 'POST', body }),
    onSuccess: (_res, vars) => {
      if (typeof vars.cardId === 'string') {
        void queryClient.invalidateQueries({ queryKey: keys.cardDetail(vars.cardId) });
      }
      void syncCardsIncremental(queryClient);
    },
  });
}

export function useTemplateMutation(project: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      method,
      templateId,
      suffix = '',
      body,
    }: {
      method: 'POST' | 'PATCH' | 'DELETE';
      templateId?: string;
      suffix?: string;
      body?: Record<string, unknown>;
    }) => {
      const base = `/api/projects/${encodeURIComponent(project)}/card-templates`;
      const path = templateId ? `${base}/${encodeURIComponent(templateId)}${suffix}` : base;
      return api<{ templates: CardTemplate[] }>(path, { method, body });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['card-templates', project] });
    },
    onError: (err: Error) => toast(err.message),
  });
}
