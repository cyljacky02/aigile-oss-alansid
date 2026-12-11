// 卡片詳情：現在輪到哪一步、底部該放什麼
import type { FlowStep } from '../../features/card/types';

export const visibleSteps = (steps: FlowStep[]) =>
  steps.filter(s => s.status !== 'notRun' && s.status !== 'skipped');

export const currentStep = (steps: FlowStep[]) =>
  steps.find(s => s.status === 'ready' || s.status === 'review' || s.status === 'stuck');

export type Ask =
  | { type: 'approve'; step: FlowStep; conditionId: string; what?: string }
  | { type: 'judge'; step: FlowStep; conditionId: string; what?: string; needReason: boolean }
  // 平台保護（提交、推送、部署…）：同意要綁定版本
  | { type: 'protect'; step: FlowStep; sha?: string }
  | { type: 'choose'; step: FlowStep }
  | { type: 'qa'; step: FlowStep }
  | { type: 'other'; step: FlowStep }
  // 沒有流程的卡：做完等我驗收、或等我拍板的決策卡
  | { type: 'verify'; step?: undefined }
  | { type: 'decide'; step?: undefined; question?: string }
  | null;

/** 這一步要我做什麼；null＝在等別人 */
export function askOf(steps: FlowStep[], meId: string): Ask {
  for (const step of steps) {
    if (step.status === 'done' || step.status === 'notRun' || step.status === 'skipped') continue;
    if (step.decision?.open && step.decision.canChoose) return { type: 'choose', step };
    for (const c of step.conditions ?? []) {
      if (c.type === 'protect' && c.canDecide && c.choices?.length)
        return { type: 'protect', step, sha: c.sha ?? undefined };
      if ((c.type === 'approve' || c.type === 'approval') && c.canDecide)
        return { type: 'approve', step, conditionId: c.id, what: c.text };
      if (c.type === 'judge' && c.canJudge)
        return {
          type: 'judge',
          step,
          conditionId: c.id,
          what: c.text,
          needReason: c.turn === 'lead' || (!!c.ai && c.ai.result !== 'pass'),
        };
    }
    const open = step.actions?.find(a => a.state !== 'done');
    if (open && (open.canConfirm || open.canAnswer)) return { type: 'qa', step };
    const doer = typeof step.doer === 'object' ? step.doer?.participantId : undefined;
    if (step.status === 'ready' && doer === meId && step.canMark) return { type: 'other', step };
  }
  return null;
}
