import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppRoutes } from './app/routes';
import './app/qr';
import './app/root.css';
import { applyStyle, applyTheme, store, STYLE_KEY, THEME_KEY } from './shared/auth/store';
import { i18nReady } from './shared/i18n';
import { ConfirmHost } from './shared/ui/confirm';
import { ToastHost } from './shared/ui/toast';
import { blockFileNavigation } from './shared/ui/file-drop';
import { startPwa } from './shared/pwa';

blockFileNavigation();
startPwa();
applyTheme(store.get(THEME_KEY));
applyStyle(store.get(STYLE_KEY));

// 照舊版的刷新節奏：不因視窗聚焦或重新連線自動重抓，失敗不自動重試
const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
    mutations: { retry: false },
  },
});

await i18nReady();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <AppRoutes />
      <ConfirmHost />
      <ToastHost />
    </QueryClientProvider>
  </StrictMode>,
);
