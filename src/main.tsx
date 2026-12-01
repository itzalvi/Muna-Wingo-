import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ApiErrorBoundary } from './components/ApiErrorBoundary.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

declare const __APP_BUILD_ID__: string;

if (import.meta.env.PROD) {
  let swRegistration: ServiceWorkerRegistration | undefined;
  let reloadingForUpdate = false;

  const triggerCleanReload = (targetBuildId?: string) => {
    if (reloadingForUpdate) return;
    try {
      const lastBuild = sessionStorage.getItem('muna_auto_update_build');
      const lastAt = Number(sessionStorage.getItem('muna_auto_update_at') || '0');
      if (targetBuildId && lastBuild === targetBuildId) return;
      if (Date.now() - lastAt < 20_000) return;
      if (targetBuildId) sessionStorage.setItem('muna_auto_update_build', targetBuildId);
      sessionStorage.setItem('muna_auto_update_at', String(Date.now()));
    } catch {
      // ignore storage errors
    }
    reloadingForUpdate = true;
    window.location.reload();
  };

  if ('serviceWorker' in navigator) {
    let hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) {
        triggerCleanReload();
      }
      hadController = true;
    });
  }

  const checkForAppUpdate = async () => {
    try {
      if (swRegistration) {
        void swRegistration.update().catch(() => {});
      }
      const res = await fetch(`/version.json?_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as { buildId?: string } | null;
      if (
        data?.buildId &&
        typeof __APP_BUILD_ID__ === 'string' &&
        data.buildId !== __APP_BUILD_ID__
      ) {
        if (swRegistration) {
          await swRegistration.update().catch(() => {});
        }
        if ('caches' in window) {
          const names = await caches.keys().catch(() => []);
          await Promise.all(names.map((n) => caches.delete(n).catch(() => false)));
        }
        triggerCleanReload(data.buildId);
      }
    } catch {
      // ignore offline update checks
    }
  };

  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      swRegistration = registration;
      if (registration) {
        setInterval(() => {
          void registration.update().catch(() => {});
        }, 45_000);
      }
    },
  });

  setTimeout(() => {
    void checkForAppUpdate();
  }, 1200);
  setInterval(() => {
    void checkForAppUpdate();
  }, 45_000);
  window.addEventListener('focus', () => {
    void checkForAppUpdate();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForAppUpdate();
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <ApiErrorBoundary>
      <App />
    </ApiErrorBoundary>
  </ErrorBoundary>
);
