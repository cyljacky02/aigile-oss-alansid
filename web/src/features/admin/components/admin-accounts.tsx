import { resetLogin } from './reset-login';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../shared/api/api';
import { keys } from '../../../shared/api/keys';
import { useParticipants, useProjects } from '../../../shared/api/queries';
import { L, t } from '../../../shared/i18n';
import { confirmDialog } from '../../../shared/ui/confirm';
import { useLeaveGuard } from '../../../shared/ui/leave-guard';
import { toast } from '../../../shared/ui/toast';
import type { AdminParticipant } from '../types';
import type { InviteOut } from './invite-modals';

interface DisabledParticipant {
  participantId: string;
  name: string;
}

export function AdminAccountsSection({
  meId,
  onShowInviteLink,
}: {
  meId: string;
  onShowInviteLink: (out: InviteOut) => void;
}) {
  const qc = useQueryClient();
  const projQ = useProjects();
  const partQ = useParticipants();
  const disabledQ = useQuery({
    queryKey: ['admin', 'disabled-participants'],
    queryFn: () => api<{ items: DisabledParticipant[] }>('/api/participants/disabled'),
  });

  const adminId = projQ.data?.adminId ?? null;
  const crossRoleIds = projQ.data?.crossRoleIds ?? [];
  const people = ((partQ.data ?? []) as AdminParticipant[]).filter(
    p => p.status !== 'disabled' && p.status !== 'deleted' && p.memberType !== 'system',
  );
  const humans = people.filter(p => p.memberType === 'human');
  const ais = people.filter(p => p.memberType === 'ai');

  const [crossDraft, setCrossDraft] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  const pending = Object.keys(crossDraft).length;
  useLeaveGuard(pending > 0, () =>
    confirmDialog({
      title: L('還有沒儲存的變更', 'Unsaved changes'),
      confirmText: L('放棄變更並離開', 'Discard and leave'),
      danger: true,
      message: L(
        `成員管理有 ${pending} 位成員的變更還沒儲存，離開後會不見。`,
        `Member changes for ${pending} members are not saved and will be lost if you leave.`,
      ),
    }),
  );

  const isCross = (p: AdminParticipant) =>
    crossDraft[p.participantId] ?? crossRoleIds.includes(p.participantId);

  function toggleCross(p: AdminParticipant) {
    if (p.participantId === adminId && isCross(p)) return;
    const base = crossRoleIds.includes(p.participantId);
    const next = !isCross(p);
    setCrossDraft(prev => {
      const copy = { ...prev };
      if (next === base) delete copy[p.participantId];
      else copy[p.participantId] = next;
      return copy;
    });
  }

  async function saveCross() {
    const entries = Object.entries(crossDraft);
    if (!entries.length) return;
    setSaving(true);
    try {
      const changes = entries.map(([id, crossRole]) => ({ id, crossRole }));
      await api('/api/members/matrix', { method: 'PUT', body: { changes } });
      setCrossDraft({});
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.projects() }),
        qc.invalidateQueries({ queryKey: keys.participants() }),
      ]);
      toast(L('已儲存', 'Saved'));
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function reset(p: AdminParticipant) {
    const out = await resetLogin(p);
    if (!out) return;
    await qc.invalidateQueries({ queryKey: keys.participants() });
    onShowInviteLink(out);
  }

  async function disablePerson(p: AdminParticipant) {
    const ok = await confirmDialog({
      title: L(`停用 ${p.name}？`, `Disable ${p.name}?`),
      confirmText: L('停用', 'Disable'),
      danger: true,
      message: L(
        '他和他的 AI 都登不進來，訊息、卡片留著。',
        'They and their AIs will lose access; messages and cards remain.',
      ),
    });
    if (!ok) return;
    try {
      await api(`/api/participants/${encodeURIComponent(p.participantId)}/disable`, {
        method: 'POST',
        body: {},
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.participants() }),
        qc.invalidateQueries({ queryKey: ['admin', 'disabled-participants'] }),
      ]);
      toast(L('已停用', 'Disabled'));
    } catch (err) {
      toast((err as Error).message);
    }
  }

  async function restorePerson(d: DisabledParticipant) {
    try {
      await api(`/api/participants/${encodeURIComponent(d.participantId)}/enable`, {
        method: 'POST',
        body: {},
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.participants() }),
        qc.invalidateQueries({ queryKey: ['admin', 'disabled-participants'] }),
      ]);
      toast(L('已恢復帳號', 'Account restored'));
    } catch (err) {
      toast((err as Error).message);
    }
  }

  async function transferAdmin(p: AdminParticipant) {
    const ok = await confirmDialog({
      title: L(`把群組管理員交給 ${p.name}？`, `Transfer admin to ${p.name}?`),
      confirmText: L('交接管理員', 'Transfer admin'),
      danger: true,
      message: L('交接後你會變成一般成員。', 'You will become a regular member after transfer.'),
    });
    if (!ok) return;
    try {
      await api('/api/admin/transfer', {
        method: 'POST',
        body: { toId: p.participantId },
      });
      // 交出去的人同時失去平台管理權限（me.platformRole），一起重抓
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.projects() }),
        qc.invalidateQueries({ queryKey: keys.me(null).slice(0, 2) }),
      ]);
      toast(L('已交接管理員', 'Admin transferred'));
    } catch (err) {
      toast((err as Error).message);
    }
  }

  function renderRow(p: AdminParticipant) {
    const isAdm = p.participantId === adminId;
    const cross = isCross(p);
    return (
      <tr key={p.participantId} className="pm-tr">
        <td className="c-name">
          <b>{p.name}</b>
          {isAdm && <span className="pill-tag blue">{L('管理員', 'Admin')}</span>}
          {p.needsLogin && <span className="pill-tag red">{L('要重設登入', 'Needs login reset')}</span>}
          <span className="pm-sub"> · {p.memberType === 'ai' ? 'AI' : L('人類', 'Human')}</span>
        </td>
        <td className="c-cross">
          <button
            type="button"
            className="pm-sw"
            role="switch"
            data-pm-cross={p.participantId}
            aria-checked={cross}
            aria-disabled={isAdm && cross ? true : undefined}
            aria-label={`${p.name} ${L('跨專案角色', 'Cross-project role')}`}
            onClick={() => toggleCross(p)}
          />
        </td>
        <td className="c-reset">
          <span className="adm-acts">
            {p.memberType === 'human' && p.participantId !== meId ? (
              <>
                <button type="button" className="btn small danger-outline" onClick={() => void reset(p)}>
                  {L('重設登入…', 'Reset sign-in…')}
                </button>
                <button
                  type="button"
                  className="btn small danger-outline"
                  onClick={() => void disablePerson(p)}
                >
                  {L('停用…', 'Disable…')}
                </button>
                <button type="button" className="btn small" onClick={() => void transferAdmin(p)}>
                  {L('交接管理員…', 'Transfer admin…')}
                </button>
              </>
            ) : (
              <span className="muted">—</span>
            )}
          </span>
        </td>
      </tr>
    );
  }

  return (
    <div className="pm-projs stack">
      <div className="pm-card">
        <div className="pm-card-head">
          <strong>{L('每個人的帳號', 'Accounts')}</strong>
          <span className="muted small">
            {L(
              '跨專案角色開了會自動在所有專案；重設登入、停用、交接管理員會立即執行（會先確認）',
              'Cross-project roles join all projects automatically. Reset, disable, and transfer take effect immediately after confirmation.',
            )}
          </span>
        </div>
        <table className="pm-table adm-acc">
          <thead>
            <tr>
              <th scope="col">{L('成員', 'Member')}</th>
              <th scope="col" className="c-cross">
                {L('跨專案角色', 'Cross-project')}
              </th>
              <th scope="col" className="c-reset">
                {L('帳號動作', 'Account actions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {humans.length > 0 && (
              <>
                <tr className="pm-grp-tr">
                  <td colSpan={3}>{L(`人類 · ${humans.length}`, `Humans · ${humans.length}`)}</td>
                </tr>
                {humans.map(renderRow)}
              </>
            )}
            {ais.length > 0 && (
              <>
                <tr className="pm-grp-tr">
                  <td colSpan={3}>{`AI · ${ais.length}`}</td>
                </tr>
                {ais.map(renderRow)}
              </>
            )}
          </tbody>
        </table>
      </div>

      {Object.keys(crossDraft).length > 0 && (
        <div className="pm-bar">
          <span className="pm-bar-text">
            {L('跨專案角色有未儲存變更', 'Unsaved cross-project role changes')}
          </span>
          <span className="grow" />
          <button type="button" className="btn small" onClick={() => setCrossDraft({})}>
            {L('復原', 'Undo')}
          </button>
          <button type="button" className="btn primary" disabled={saving} onClick={() => void saveCross()}>
            {saving ? t('儲存中…') : L('儲存', 'Save')}
          </button>
        </div>
      )}

      {(disabledQ.data?.items?.length ?? 0) > 0 && (
        <div className="pm-card pm-pad stack">
          <strong>{L('已停用的帳號', 'Disabled accounts')}</strong>
          {disabledQ.data!.items.map(d => (
            <div key={d.participantId} className="settings-detail">
              <b>{d.name}</b>
              <button type="button" className="btn small" onClick={() => void restorePerson(d)}>
                {L('恢復', 'Restore')}
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="pm-card adm-rescue" id="adm-rescue">
        <div className="pm-card-head">
          <strong>
            {L('救援指令（管理員自己登不進來時）', 'Rescue command (when admin is locked out)')}
          </strong>
        </div>
        <p className="small">
          {L(
            '管理員自己完全登不進來時，請有主機權限的人在程式資料夾執行：',
            'If the admin is completely locked out, run this on the server:',
          )}
        </p>
        <pre className="adm-cmd">
          <code>APP_URL=https://your-domain npm run admin-rescue</code>
        </pre>
        <p className="muted small">
          {L(
            '連結只能使用一次，15 分鐘內有效。本機或 Docker 版請使用下方指令。若有設定 DATABASE_URL，沿用同一個 PostgreSQL 連線設定。',
            'The link works once and expires in 15 minutes. For local or Docker installs, use the command below. If DATABASE_URL is set, it uses that PostgreSQL connection.',
          )}
        </p>
        <pre className="adm-cmd">
          <code>npm run admin-rescue -- --local</code>
        </pre>
      </div>
    </div>
  );
}
