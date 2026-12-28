import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';

/**
 * Registers the Workbox service worker and renders a subtle, non-blocking pill
 * whenever a newer app build is ready to activate.
 */
export function PwaUpdateToast() {
  const [needRefresh, setNeedRefresh] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          setNeedRefresh(true);
        },
        onRegisterError() {
          // Ignore registration errors in dev, test, or restricted browser contexts.
        },
      });
      updateSwRef.current = updateSW;
    } catch {
      // Safe no-op if SW registration is unavailable in the current environment.
    }
  }, []);

  if (!needRefresh) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(64px+env(safe-area-inset-bottom))] left-1/2 z-40 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2.5 rounded-full border border-accent/40 bg-surface/95 px-3.5 py-2 text-xs text-ink shadow-2xl backdrop-blur-md lg:bottom-5"
    >
      <span className="whitespace-nowrap font-semibold">Nova versão disponível</span>
      <button
        type="button"
        onClick={() => void updateSwRef.current?.(true)}
        className="inline-flex min-h-[30px] items-center gap-1 rounded-full bg-accent px-3 text-xs font-extrabold text-[#171614] hover:opacity-95"
      >
        <RefreshCw className="h-3 w-3" />
        <span>Atualizar</span>
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        aria-label="Dispensar aviso de atualização"
        className="flex h-7 w-7 items-center justify-center rounded-full text-ink-secondary hover:bg-elevated hover:text-ink"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
