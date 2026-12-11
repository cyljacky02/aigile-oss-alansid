// 可安裝網頁：註冊背景程式、接安裝提示、這台裝置的推播訂閱
import { useSyncExternalStore } from 'react';

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let installPrompt: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(f => f());

export function startPwa() {
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    installPrompt = e as InstallPrompt;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    emit();
  });
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', e => {
    const data = e.data as { type?: string; url?: string } | null;
    if (data?.type !== 'open' || !data.url) return;
    const url = new URL(data.url, location.origin);
    if (url.origin === location.origin) location.assign(url.href);
  });
  // 開發伺服器、http 的自架站註冊不了：安裝與推播本來就要 https，其他功能照常
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

export const useCanInstall = () =>
  useSyncExternalStore(
    f => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => !!installPrompt,
  );

export async function install() {
  const prompt = installPrompt;
  if (!prompt) return;
  await prompt.prompt();
  await prompt.userChoice;
  installPrompt = null;
  emit();
}

export const isInstalled = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export type PushSupport = 'ok' | 'ios-needs-install' | 'unsupported';
export function pushSupport(): PushSupport {
  if (isIos() && !isInstalled()) return 'ios-needs-install';
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
    ? 'ok'
    : 'unsupported';
}

/** 瀏覽器與系統的簡稱，列在「已開通知的裝置」 */
export function deviceName() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\/|CriOS\//.test(ua)
        ? 'Chrome'
        : 'Safari';
  const os = isIos()
    ? 'iPhone / iPad'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS/.test(ua)
          ? 'Mac'
          : 'Linux';
  return `${os} · ${browser}`;
}

const keyBytes = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** 訂閱這台裝置。使用者還沒允許通知時，瀏覽器會在這裡跳詢問 */
export async function subscribe(publicKey: string) {
  if ((await Notification.requestPermission()) !== 'granted') return null;
  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;
  const old = await reg.pushManager.getSubscription();
  // 伺服器換過金鑰的話舊訂閱送不到，一律重訂
  if (old) await old.unsubscribe();
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
}
