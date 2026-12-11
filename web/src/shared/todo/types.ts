// 「要你處理」用到的伺服器回應型別（首頁、收件匣、側欄徽章共用）
import type { RepoComparison } from '../ui/compare-links';
import type { Card, ParticipantRef, Suggestion } from '../cards/types.ts';

export interface TeamDecision {
  messageId: string;
  cardId?: string | null;
  project?: string | null;
  title?: string;
  deciderId?: string;
  author?: ParticipantRef | null;
  createdAt: string;
  replyCount?: number;
}
export interface TeamMember {
  participantId: string;
  name: string;
  memberType: 'human' | 'ai' | 'system';
  ownerParticipantId?: string;
  projects?: string[];
  isOnline?: boolean;
  status?: { state?: string; title?: string; cardId?: string | null; source?: string; at?: string | null };
  lastSeenAt?: string | null;
  tokenExpired?: boolean;
  standby?: boolean;
  wakesToday?: number;
  aiState?: { wakeMode?: string } | null;
}
export interface TeamStatus {
  now?: string;
  decisions: TeamDecision[];
  unanswered?: {
    participantId: string;
    messageId: string;
    name: string;
    since: string;
    project?: string | null;
  }[];
  members?: TeamMember[];
}

export interface Notice {
  notificationId: string;
  messageId: string;
  project?: string | null;
  preview?: string;
  createdAt: string;
  sender: ParticipantRef & { system?: boolean; cloud?: unknown };
  reasons: string[];
  dm?: boolean;
  ask?: boolean;
  cardIds?: string[];
  flowAction?: string;
  flowStep?: string;
  memberRoleChange?: { role: string | null; responsibility: string | null };
}
export interface NoticesResponse {
  items: Notice[];
  hasMore?: boolean;
  total?: number;
}
/** 安全通知、申請結果（只給本人帳號） */
export interface AccountNotice {
  id: string;
  kind: string;
  detail: string;
  createdAt: string;
  readAt?: string | null;
}
export interface JoinRequest {
  id: string;
  project: string;
  projectName: string;
  name: string;
  note?: string;
  createdAt: string;
}
export interface SkillReview {
  skillId: string;
  project: string;
  name: string;
  version: number;
  scripts?: number;
  canReview?: boolean;
  uploadedBy?: ParticipantRef | null;
  uploadedAt: string;
}
export interface CodeReviewAsk {
  cardId: string;
  roundId?: string;
  project: string;
  title: string;
  author?: ParticipantRef | null;
  version?: string;
  note?: string;
  branch?: string;
  diffDocId?: string;
  compareUrl?: string;
  comparisons?: RepoComparison[];
  messageId?: string;
  humanPass?: string;
  canApproveCommit?: boolean;
  sequence?: number;
}
export interface FlowTodoItem {
  id?: string;
  cardId?: string;
  stepId?: string;
  actionId?: string;
  project: string;
  title?: string;
  name?: string;
  kind?: string;
  count?: number;
  askedBy?: ParticipantRef | null;
  owner?: string;
  delegate?: string;
  protected?: boolean;
  version?: number;
  children?: { cardId: string; title: string }[];
}
export interface FlowTodo {
  qa: FlowTodoItem[];
  late: FlowTodoItem[];
  delegated: FlowTodoItem[];
}

export type TodoKind =
  '決策' | '需確認' | '建議' | '驗收' | '回覆' | '私訊' | '通知' | '申請' | '審查' | '核准' | '流程';

export interface TodoItem {
  /** 專案 id；null＝跨專案 */
  p: string | null;
  kind: TodoKind;
  title: string;
  key: string;
  mid?: string;
}

export interface TodoInput {
  meId: string;
  isHuman: boolean;
  mine: string[];
  cards: Card[];
  cardsLoaded: boolean;
  suggestions: Suggestion[];
  team: TeamStatus | null;
  notices: Notice[];
  joins: JoinRequest[];
  skillReviews: SkillReview[];
  reviews: CodeReviewAsk[];
  flow: FlowTodo;
  /** 專案代號（判斷文字裡的卡號） */
  projectCodes: string[];
  projects: { id: string; name: string }[];
  /** 已經回覆過的 [需確認] 訊息 */
  answered: ReadonlySet<string>;
  /** 載到的訊息原文（messageId → text） */
  texts: ReadonlyMap<string, string>;
  /** 加入申請、技能核准是否輪到我 */
  dueForMe: (project: string, at: string) => boolean;
}
