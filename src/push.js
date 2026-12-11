// 推播通知：每台裝置自己開。只推三種：要你回覆、要你同意、輪到你；一般 @ 只留在平台上
import { allowedEndpoint, importVapid, sendPush, validKeys } from './web-push.js';

const MAX_PER_PERSON = 10;
const CARD_RE = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/;
const FLOW_RE = /^(flowdoer_|flowv2_|flow_parent_)/; // 平台自動發的流程通知
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** 一則訊息要推出去的內容 */
export function pushContent({ messageId, text, requestId, authorName, projectName, projectPath }) {
  const plain = String(text || '').replace(/^\s*\[[^\]]{1,10}\]\s*/, '').replace(/【[^】]*】/g, '').replace(/\s+/g, ' ').trim();
  const flow = FLOW_RE.test(requestId || '');
  const card = flow ? CARD_RE.exec(text)?.[1] : null;
  const kind = !flow ? '要你回覆' : /同意|點頭/.test(plain) ? '要你同意' : '輪到你';
  const where = card || projectName;
  return {
    title: where ? `${kind}：${where}` : kind,
    body: clip(`${authorName}：${plain}`, 160),
    url: `${projectPath}/messages${card ? `#card/${card}` : `#msg-${messageId}`}`,
    tag: messageId,
  };
}

export function registerPush({ route, db, config, readJson, invalid, requireHuman, ApiError, randId, nowIso, fetchImpl }) {
  const publicKey = String(config.vapidPublicKey || '').trim();
  const privateKey = String(config.vapidPrivateKey || '').trim();
  const subject = String(config.vapidSubject || '').trim() || 'https://github.com/alansid/aigile-oss';
  let vapidPromise = null;
  const vapid = () => (vapidPromise ??= publicKey && privateKey
    ? importVapid(publicKey, privateKey).then(key => ({ publicKey, key, subject }))
        .catch(e => { console.error('push disabled:', e.message); return null; })
    : Promise.resolve(null));
  const send = (...args) => sendPush(...args, fetchImpl || fetch);

  // 推播跟著登入的裝置：那台登出或登入過期就不再送
  const liveSubs = ids => db.all(`SELECT s.id, s.participant_id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s
    JOIN devices d ON d.id = s.device_id AND d.participant_id = s.participant_id
    WHERE s.participant_id IN (${ids.map(() => '?').join(',')}) AND d.revoked_at IS NULL AND d.expires_at > ?`, ...ids, Date.now());

  async function deliver(sub, payload, keys) {
    const status = await send(sub, payload, keys);
    if (status === 404 || status === 410) await db.run('DELETE FROM push_subscriptions WHERE id = ?', sub.id);
    return status;
  }

  const own = me => { requireHuman(me); if (!me.deviceId) throw new ApiError(400, 'PUSH_NEEDS_DEVICE', '請重新登入這台裝置後再開通知'); };

  route('GET', '/api/push', async ({ me }) => {
    requireHuman(me);
    const rows = await db.all(`SELECT s.id, s.device_id, s.label, s.created_at, s.endpoint FROM push_subscriptions s
      JOIN devices d ON d.id = s.device_id WHERE s.participant_id = ? AND d.revoked_at IS NULL AND d.expires_at > ? ORDER BY s.created_at`, me.id, Date.now());
    return {
      publicKey: (await vapid()) ? publicKey : null,
      items: rows.map(r => ({ id: r.id, label: r.label, createdAt: r.created_at, current: r.device_id === me.deviceId, endpoint: r.device_id === me.deviceId ? r.endpoint : undefined })),
    };
  });

  route('POST', '/api/push', async ({ me, req }) => {
    own(me);
    if (!(await vapid())) throw new ApiError(503, 'PUSH_DISABLED', '管理員還沒設定推播金鑰');
    const { endpoint, keys, label } = await readJson(req);
    if (typeof endpoint !== 'string' || endpoint.length > 1000 || !allowedEndpoint(endpoint)) throw invalid('這個瀏覽器的推播服務不支援');
    if (!validKeys(keys?.p256dh, keys?.auth)) throw invalid('推播訂閱資料不完整');
    const name = clip(String(label || '').trim(), 60);
    const id = randId('push');
    await db.batch([
      ['DELETE FROM push_subscriptions WHERE endpoint = ? OR (participant_id = ? AND device_id = ?)', [endpoint, me.id, me.deviceId]],
      ['INSERT INTO push_subscriptions (id, participant_id, device_id, endpoint, p256dh, auth, label, created_at) VALUES (?,?,?,?,?,?,?,?)',
        [id, me.id, me.deviceId, endpoint, keys.p256dh, keys.auth, name, nowIso()]],
    ]);
    const all = await db.all('SELECT id FROM push_subscriptions WHERE participant_id = ? ORDER BY created_at DESC, id', me.id);
    for (const old of all.slice(MAX_PER_PERSON)) await db.run('DELETE FROM push_subscriptions WHERE id = ?', old.id);
    return { id };
  });

  route('DELETE', '/api/push/:id', async ({ me, params }) => {
    requireHuman(me);
    const r = await db.run('DELETE FROM push_subscriptions WHERE id = ? AND participant_id = ?', params.id, me.id);
    if (!r.changes) throw new ApiError(404, 'NOT_FOUND', '找不到這台裝置');
    return { ok: true };
  });

  route('POST', '/api/push/test', async ({ me }) => {
    own(me);
    const keys = await vapid();
    if (!keys) throw new ApiError(503, 'PUSH_DISABLED', '管理員還沒設定推播金鑰');
    const sub = (await liveSubs([me.id])).length && await db.get('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE participant_id = ? AND device_id = ?', me.id, me.deviceId);
    if (!sub) throw new ApiError(404, 'NOT_FOUND', '這台裝置還沒開通知');
    const status = await deliver(sub, { title: '通知已開好', body: '之後輪到你、要你回覆或同意時，會在這裡通知你。', url: '/', tag: 'push-test' }, keys)
      .catch(() => 0);
    if (status < 200 || status >= 300) throw new ApiError(502, 'PUSH_FAILED', '推播服務沒有收下，請關掉通知再開一次');
    return { ok: true };
  });

  return {
    /** 送給這些人所有開了通知的裝置；失敗只記錄，不影響發訊息 */
    async notify(participantIds, content) {
      if (!participantIds.length) return;
      const keys = await vapid();
      if (!keys) return;
      const subs = await liveSubs(participantIds);
      const results = await Promise.allSettled(subs.map(s => deliver(s, content, keys)));
      for (const r of results) if (r.status === 'rejected') console.error('push failed:', r.reason?.message);
    },
  };
}
