import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../shared/api/api';
import { L, t } from '../../../shared/i18n';
import { confirmDialog } from '../../../shared/ui/confirm';
import { groupName } from '../../../shared/ui/group-name';
import { Select } from '../../../shared/ui/select';
import { toast } from '../../../shared/ui/toast';
import { PlatformConnectionTemplates } from './platform-connection-templates';

interface GroupSettingsRes {
  openJoin?: boolean;
  roomCodeSet?: boolean;
  /** 'env'＝目前用安裝時的環境變數 */
  source?: { openJoin?: string; roomCode?: string };
}

interface GroupEvent {
  at: string;
  text: string;
}

interface AiToolItem {
  key: string;
  name: string;
  on: boolean;
}

interface AiToolsRes {
  transport: string;
  tools: AiToolItem[];
}

const localTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export function AdminGroupSection() {
  const qc = useQueryClient();
  const gsQ = useQuery({
    queryKey: ['admin', 'group-settings'],
    queryFn: () => api<GroupSettingsRes>('/api/group/settings'),
  });
  const eventsQ = useQuery({
    queryKey: ['admin', 'group-settings', 'events'],
    queryFn: () => api<{ items: GroupEvent[] }>('/api/group/events?limit=30'),
  });
  const fromEnv = (key: 'openJoin' | 'roomCode') =>
    gsQ.data?.source?.[key] === 'env' && (
      <span className="pm-sub">
        {L(
          '目前用的是安裝時的設定；在這裡改過就以這裡為準',
          'Using the install-time setting; changing it here takes over.',
        )}
      </span>
    );
  const [gName, setGName] = useState(groupName);
  const [savingName, setSavingName] = useState(false);
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [savingCode, setSavingCode] = useState(false);

  async function saveRoomCode() {
    const code = roomCodeInput.trim();
    if (code.length < 4) return;
    setSavingCode(true);
    try {
      await api('/api/group/settings', { method: 'PUT', body: { roomCode: code } });
      setRoomCodeInput('');
      await qc.invalidateQueries({ queryKey: ['admin', 'group-settings'] });
      toast(L('已設定群組密碼', 'Group passcode set'));
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSavingCode(false);
    }
  }

  async function clearRoomCode() {
    const ok = await confirmDialog({
      title: L('清除群組密碼？', 'Clear group passcode?'),
      confirmText: L('清除密碼', 'Clear'),
      danger: true,
    });
    if (!ok) return;
    setSavingCode(true);
    try {
      await api('/api/group/settings', { method: 'PUT', body: { roomCode: '' } });
      await qc.invalidateQueries({ queryKey: ['admin', 'group-settings'] });
      toast(L('已清除群組密碼', 'Group passcode cleared'));
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSavingCode(false);
    }
  }

  async function saveGroupName() {
    if (!gName.trim()) return;
    setSavingName(true);
    try {
      await api('/api/group', { method: 'PUT', body: { name: gName.trim() } });
      toast(L('已儲存群組名稱', 'Group name saved'));
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSavingName(false);
    }
  }

  async function toggleOpenJoin() {
    if (!gsQ.data) return;
    try {
      await api('/api/group/settings', {
        method: 'PUT',
        body: { openJoin: !gsQ.data.openJoin },
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'group-settings'] });
      toast(L('已更新註冊設定', 'Registration setting updated'));
    } catch (err) {
      toast((err as Error).message);
    }
  }

  return (
    <div className="pm-projs stack">
      <div className="pm-card pm-setrow pm-group-name">
        <label htmlFor="pm-group-name">{L('群組名稱', 'Group name')}</label>
        <input id="pm-group-name" maxLength={30} value={gName} onChange={e => setGName(e.target.value)} />
        <button
          type="button"
          className="btn small primary"
          disabled={savingName}
          onClick={() => void saveGroupName()}
        >
          {savingName ? t('儲存中…') : t('儲存')}
        </button>
        <span className="muted small">
          {L(
            '顯示在登入頁、左上角、分頁標題與 AI 接入設定。',
            'Shown on the sign-in page, sidebar, tab title, and AI onboarding.',
          )}
        </span>
      </div>

      {gsQ.isLoading ? (
        <p className="muted pm-pad">{t('載入中…')}</p>
      ) : gsQ.data ? (
        <div className="pm-card stack pm-join-set">
          <div className="pm-setrow">
            <div>
              <b>{L('開放自己註冊', 'Open registration')}</b>
              <p className="muted small" style={{ margin: 0 }}>
                {gsQ.data.openJoin
                  ? L('打開中：拿到網址的成員可以自己註冊。', 'Open: members with the URL can register.')
                  : L('關閉中：只能透過邀請連結加入。', 'Closed: invite link required.')}
              </p>
              {fromEnv('openJoin')}
            </div>
            <button
              type="button"
              className="pm-sw"
              role="switch"
              data-pp="openjoin"
              aria-checked={!!gsQ.data.openJoin}
              aria-label={L('開放自己註冊', 'Open registration')}
              onClick={() => void toggleOpenJoin()}
            />
          </div>
          <div className="pm-setrow">
            <div>
              <label htmlFor="pm-room-code">
                <b>{L('群組密碼', 'Group passcode')}</b>
              </label>
              <span className="muted small" style={{ marginLeft: 8 }}>
                {gsQ.data.roomCodeSet ? L('已設定', 'Set') : L('未設定', 'Not set')}
              </span>
              {fromEnv('roomCode')}
            </div>
            <div className="row wrap">
              <input
                id="pm-room-code"
                type="password"
                autoComplete="new-password"
                value={roomCodeInput}
                onChange={e => setRoomCodeInput(e.target.value)}
                placeholder={L('至少 4 字', 'Min 4 chars')}
              />
              <button
                type="button"
                className="btn small primary"
                data-pp="roomcode"
                disabled={savingCode}
                onClick={() => void saveRoomCode()}
              >
                {L('設定密碼', 'Set passcode')}
              </button>
              {gsQ.data.roomCodeSet && (
                <button
                  type="button"
                  className="btn small danger-outline"
                  data-pp="roomclear"
                  disabled={savingCode}
                  onClick={() => void clearRoomCode()}
                >
                  {L('清除', 'Clear')}
                </button>
              )}
            </div>
          </div>
          <details className="ui-fold audit pm-gs-log">
            <summary>{L('群組異動紀錄', 'Group change log')}</summary>
            <ul className="pa-log">
              {eventsQ.data?.items.map(e => (
                <li key={`${e.at}${e.text}`}>
                  <span className="muted small">{localTime(e.at)}</span> {e.text}
                </li>
              ))}
              {!eventsQ.data?.items.length && (
                <li className="muted small">{L('還沒有紀錄', 'No entries yet')}</li>
              )}
            </ul>
          </details>
        </div>
      ) : null}
      <PlatformConnectionTemplates />
    </div>
  );
}

export function AdminToolsSection() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['admin', 'ai-tools'],
    queryFn: () => api<AiToolsRes>('/api/ai-tools'),
  });
  const [transportOverride, setTransportOverride] = useState<string | null>(null);
  const [offSet, setOffSet] = useState<Set<string> | null>(null);
  const [saving, setSaving] = useState(false);

  if (q.isLoading) return <p className="muted pm-pad">{t('載入中…')}</p>;
  if (!q.data?.tools?.length) return <p className="error pm-pad">{(q.error as Error)?.message}</p>;

  const d = q.data;
  const transport = transportOverride ?? (d.transport || 'mcp');
  const currentOff = offSet ?? new Set(d.tools.filter(x => !x.on).map(x => x.key));
  const nOn = d.tools.filter(x => !currentOff.has(x.key)).length;

  async function saveTransport() {
    setSaving(true);
    try {
      await api('/api/ai-tools/transport', { method: 'PUT', body: { transport } });
      await qc.invalidateQueries({ queryKey: ['admin', 'ai-tools'] });
      toast(L('已儲存 AI 接入模式', 'AI transport saved'));
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function saveTools() {
    if (nOn < 1) {
      toast(L('至少要留一個工具開著', 'Keep at least one tool enabled'));
      return;
    }
    setSaving(true);
    try {
      await api('/api/ai-tools', { method: 'PUT', body: { off: [...currentOff] } });
      setOffSet(null);
      await qc.invalidateQueries({ queryKey: ['admin', 'ai-tools'] });
      toast(L('已儲存 AI 工具設定', 'AI tools saved'));
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pm-projs stack">
      <div className="pm-card pm-setrow">
        <span className="field-label">{L('AI 接入模式', 'AI transport mode')}</span>
        <Select
          label={L('AI 接入模式', 'AI transport mode')}
          value={transport}
          options={[
            { value: 'mcp', label: 'MCP', keep: true },
            { value: 'rest', label: 'REST', keep: true },
          ]}
          onChange={setTransportOverride}
        />
        <button
          type="button"
          className="btn small primary"
          disabled={saving}
          onClick={() => void saveTransport()}
        >
          {t('儲存')}
        </button>
        <span className="muted small">
          {L('套用到全站之後複製的一行啟動指令。', 'Applies to new one-line launch commands.')}
        </span>
      </div>

      <div className="pm-card pm-tools">
        <div className="pm-card-head">
          <strong>{L('可以用的 AI 工具', 'Enabled AI tools')}</strong>
          <span className="grow" />
          <button
            type="button"
            className="btn small primary"
            disabled={saving}
            onClick={() => void saveTools()}
          >
            {t('儲存')}
          </button>
        </div>
        <p className="muted small pm-tools-hint">
          {L(
            '取消勾選的工具不會出現在「我的 AI › 接入」，也拿不到接入文字與一行啟動。已經用它接好的 AI 照常運作。至少要留一個開著。',
            'Unchecked tools are hidden from My AI onboarding. Existing connected AIs keep working. At least one tool must remain enabled.',
          )}
        </p>
        <div className="pm-tools-list" role="group" aria-label={L('可以用的 AI 工具', 'Enabled AI tools')}>
          {d.tools.map(tool => {
            const checked = !currentOff.has(tool.key);
            return (
              <label key={tool.key} className="chk">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={e => {
                    const next = new Set(currentOff);
                    if (e.target.checked) next.delete(tool.key);
                    else next.add(tool.key);
                    setOffSet(next);
                  }}
                />
                {tool.key === 'other' ? L('其他', 'Other') : tool.name}
                {tool.key === 'other' && <span className="muted small">opencode, Gemini CLI, Cursor...</span>}
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
