// 個人設定「通知」：這台裝置要不要收推播、其他開著的裝置、安裝成 app
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../../shared/api/api';
import { L } from '../../../../shared/i18n';
import {
  currentSubscription,
  deviceName,
  install,
  isInstalled,
  pushSupport,
  subscribe,
  useCanInstall,
} from '../../../../shared/pwa';
import { toast } from '../../../../shared/ui/toast';
import { shortDate } from './time';
import './notify-section.css';

interface PushState {
  publicKey: string | null;
  items: Array<{ id: string; label: string; createdAt: string; current: boolean; endpoint?: string }>;
}
const KEY = ['my-push'];

export function NotifySection() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => api<PushState>('/api/push') });
  const support = pushSupport();
  const canInstall = useCanInstall();
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(() => support === 'ok' && Notification.permission === 'denied');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (support !== 'ok') return;
    void currentSubscription().then(s => setEndpoint(s?.endpoint ?? null));
  }, [support]);

  const current = data?.items.find(d => d.current);
  // 伺服器和瀏覽器都記得同一個訂閱才算開著
  const on = !blocked && !!current && current.endpoint === endpoint;

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      await qc.invalidateQueries({ queryKey: KEY });
      setBusy(false);
    }
  }

  const toggle = () =>
    run(async () => {
      if (on) {
        await api(`/api/push/${encodeURIComponent(current.id)}`, { method: 'DELETE' });
        await (await currentSubscription())?.unsubscribe();
        setEndpoint(null);
        return;
      }
      const sub = await subscribe(data!.publicKey!);
      if (!sub) {
        setBlocked(Notification.permission === 'denied');
        return;
      }
      await api('/api/push', { method: 'POST', body: { ...sub.toJSON(), label: deviceName() } });
      setEndpoint(sub.endpoint);
      await api('/api/push/test', { method: 'POST' });
      toast(L('通知已開好', 'Notifications are on'));
    });

  const remove = (id: string) =>
    run(async () => {
      await api(`/api/push/${encodeURIComponent(id)}`, { method: 'DELETE' });
      toast(L('已移除', 'Removed'));
    });

  const test = () =>
    run(async () => {
      await api('/api/push/test', { method: 'POST' });
      toast(L('已送出測試通知', 'Test notification sent'));
    });

  return (
    <div className="notify" data-testid="notify-section">
      <div className="switch-row">
        <div>
          <b>{L('在這台裝置收通知', 'Notify me on this device')}</b>
          <span className="muted small">{deviceName()}</span>
        </div>
        <button
          type="button"
          className="switch"
          role="switch"
          id="set-push"
          aria-checked={on}
          aria-label={L('在這台裝置收通知', 'Notify me on this device')}
          disabled={busy || support !== 'ok' || !data?.publicKey || blocked}
          onClick={() => void toggle()}
        >
          <span />
        </button>
      </div>
      {error && <p className="error">{error.message}</p>}
      {data && !data.publicKey && (
        <p className="notify-box warn">
          {L(
            '這個站還沒設定推播金鑰，請管理員設定後再開。',
            'Push keys are not configured on this server yet. Ask your admin.',
          )}
        </p>
      )}
      {support === 'ios-needs-install' && (
        <div className="notify-box info">
          <b>{L('iPhone 要先「加到主畫面」才能收通知', 'On iPhone, add to Home Screen first')}</b>
          <p>{L('這是 Apple 的規定（iOS 16.4 以上）。', 'Apple requires this (iOS 16.4 or later).')}</p>
          <ol>
            <li>{L('按瀏覽器的分享按鈕', 'Tap the Share button')}</li>
            <li>{L('選「加入主畫面」', 'Choose “Add to Home Screen”')}</li>
            <li>
              {L(
                '從主畫面的平台圖示打開，再回來開這個開關',
                'Open the app from your Home Screen, then turn this on',
              )}
            </li>
          </ol>
        </div>
      )}
      {support === 'unsupported' && (
        <p className="notify-box warn">
          {L(
            '這個瀏覽器不支援通知，平台其他功能照常可用。',
            'This browser does not support notifications. Everything else works as usual.',
          )}
        </p>
      )}
      {blocked && (
        <div className="notify-box warn">
          <b>{L('通知被瀏覽器擋了', 'Notifications are blocked')}</b>
          <p>
            {L(
              '你之前按了「封鎖」，平台沒辦法再跳出詢問。請到：',
              'You chose “Block” earlier, so the browser will not ask again. To fix it:',
            )}
          </p>
          <ol>
            <li>{L('網址列左邊的圖示 →「權限」', 'Click the icon left of the address → Permissions')}</li>
            <li>{L('「通知」改成「允許」', 'Set Notifications to Allow')}</li>
            <li>{L('重新整理後再開這個開關', 'Reload, then turn this on')}</li>
          </ol>
        </div>
      )}
      <p className="muted small">
        {L(
          '會通知：輪到你、要你回覆、要你同意。',
          'You are notified when it is your turn, or a reply or approval is needed.',
        )}
      </p>
      {on && (
        <div className="notify-row">
          <span>{L('送一則測試通知', 'Send a test notification')}</span>
          <button type="button" className="btn small" disabled={busy} onClick={() => void test()}>
            {L('測試', 'Test')}
          </button>
        </div>
      )}
      {!!data?.items.length && (
        <>
          <h4>{L('已開通知的裝置', 'Devices with notifications')}</h4>
          {data.items.map(d => (
            <div key={d.id} className="notify-row">
              <span>
                {d.label || L('瀏覽器', 'Browser')}
                <span className="muted small"> · {shortDate(d.createdAt)}</span>
              </span>
              {d.current ? (
                <span className="pill-tag blue">{L('這台', 'Current')}</span>
              ) : (
                <button type="button" className="btn small" disabled={busy} onClick={() => void remove(d.id)}>
                  {L('移除', 'Remove')}
                </button>
              )}
            </div>
          ))}
        </>
      )}
      <h4>{L('安裝', 'Install')}</h4>
      {isInstalled() ? (
        <p className="muted small">
          {L(
            '已安裝成 app，有新版時下次開啟自動更新。',
            'Installed. New versions load the next time you open it.',
          )}
        </p>
      ) : (
        <div className="notify-row">
          <span>
            {L('安裝成 app', 'Install as an app')}
            <span className="muted small notify-sub">
              {canInstall
                ? L(
                    '有自己的圖示、獨立視窗，不顯示網址列',
                    'Its own icon and window, without the address bar',
                  )
                : L(
                    '在瀏覽器選單選「安裝」或「加到主畫面」',
                    'Use “Install” or “Add to Home Screen” in your browser menu',
                  )}
            </span>
          </span>
          {canInstall && (
            <button type="button" className="btn small primary" onClick={() => void install()}>
              {L('安裝', 'Install')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
