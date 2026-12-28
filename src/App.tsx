import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Heart, Loader2, RefreshCw, Trophy } from 'lucide-react';
import { loadManifest } from '@/storage';
import { useProfile } from '@/hooks/useProfile';
import { useAuth } from '@/hooks/useAuth';
import { usePwaInstall } from '@/hooks/usePwaInstall';
import { AppShell } from '@/components/layout/AppShell';
import type { AppRoute } from '@/components/layout/BottomNav';
import { PwaUpdateToast } from '@/components/pwa/PwaUpdateToast';
import { RankedView } from '@/features/ranked/RankedView';
import type { BoardTheme, DatasetManifest, PlayerPreferences } from '@/types';

const RushView = lazy(() =>
  import('@/features/rush/RushView').then((m) => ({ default: m.RushView })),
);
const ThemesView = lazy(() =>
  import('@/features/themes/ThemesView').then((m) => ({ default: m.ThemesView })),
);
const DailyView = lazy(() =>
  import('@/features/daily/DailyView').then((m) => ({ default: m.DailyView })),
);
const ReviewView = lazy(() =>
  import('@/features/review/ReviewView').then((m) => ({ default: m.ReviewView })),
);
const AuthModal = lazy(() =>
  import('@/components/auth/AuthModal').then((m) => ({ default: m.AuthModal })),
);
const ProfileModal = lazy(() =>
  import('@/components/profile/ProfileModal').then((m) => ({ default: m.ProfileModal })),
);

interface RushHud {
  active: boolean;
  score: number;
  lives: number;
  timeLabel: string;
}

function ViewLoadingFallback() {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
      <Loader2 className="h-7 w-7 animate-spin text-accent" />
      <span className="text-sm font-medium text-ink-secondary">Carregando modo...</span>
    </div>
  );
}

export function App() {
  const [route, setRoute] = useState<AppRoute>('ranked');
  const [manifest, setManifest] = useState<DatasetManifest | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [authModal, setAuthModal] = useState<{ open: boolean; tab: 'login' | 'register' }>({
    open: false,
    tab: 'login',
  });
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [rushHud, setRushHud] = useState<RushHud | null>(null);

  const fetchManifest = useCallback(async () => {
    setManifestError(null);
    try {
      const data = await loadManifest();
      setManifest(data);
    } catch {
      setManifestError(
        'Não foi possível carregar o catálogo de puzzles. Verifique sua conexão e tente novamente.',
      );
    }
  }, []);

  useEffect(() => {
    void fetchManifest();
  }, [fetchManifest]);

  const profileCtrl = useProfile(manifest?.version ?? '');
  const authCtrl = useAuth(profileCtrl, manifest?.version ?? '');
  const pwaInstall = usePwaInstall();

  const profile = profileCtrl.profile;
  const isAuthenticated = authCtrl.authState.status === 'authenticated';

  const handleUpdatePreferences = useCallback(
    async (patch: Partial<PlayerPreferences>) => {
      await profileCtrl.updatePreferences(patch);
      authCtrl.notifyActivity(0);
    },
    [authCtrl, profileCtrl],
  );

  const handleSelectBoardTheme = useCallback(
    (theme: BoardTheme) => {
      void profileCtrl.setBoardTheme(theme);
      authCtrl.notifyActivity(0);
    },
    [authCtrl, profileCtrl],
  );

  const handleToggleSound = useCallback(() => {
    if (!profile) {
      return;
    }
    void profileCtrl.updatePreferences({
      soundEnabled: !profile.preferences.soundEnabled,
    });
    authCtrl.notifyActivity(0);
  }, [authCtrl, profile, profileCtrl]);

  const handleNavigate = useCallback((nextRoute: AppRoute) => {
    setRoute(nextRoute);
    if (nextRoute !== 'rush') {
      setRushHud(null);
    }
  }, []);

  const headerMetric = (() => {
    if (route === 'rush' && rushHud?.active) {
      return (
        <div className="flex items-center gap-2 rounded-full bg-surface px-2.5 py-1 text-xs font-bold tabular-nums">
          <span className="text-accent">{rushHud.score}</span>
          <span className="font-mono text-ink">{rushHud.timeLabel}</span>
          <span className="flex items-center gap-0.5">
            {[0, 1, 2].map((i) => (
              <Heart
                key={i}
                className={`h-3 w-3 ${
                  i < rushHud.lives ? 'fill-danger text-danger' : 'text-ink-muted/30'
                }`}
              />
            ))}
          </span>
        </div>
      );
    }
    if (profile) {
      return (
        <div className="flex items-center gap-1 rounded-full bg-surface px-2.5 py-1 text-xs font-extrabold text-accent tabular-nums">
          <Trophy className="h-3.5 w-3.5" />
          <span>{Math.round(profile.glicko.rating)}</span>
        </div>
      );
    }
    return null;
  })();

  const lockScroll = route === 'ranked' || route === 'daily' || route === 'review' || route === 'rush';

  return (
    <>
      <AppShell
        activeRoute={route}
        onNavigate={handleNavigate}
        profile={profile}
        isAuthenticated={isAuthenticated}
        syncStatus={authCtrl.syncStatus}
        dueMistakesCount={profileCtrl.dueMistakesCount}
        headerMetric={headerMetric}
        onOpenAuth={() => setAuthModal({ open: true, tab: 'login' })}
        onOpenProfile={() => setProfileModalOpen(true)}
        onSelectBoardTheme={handleSelectBoardTheme}
        onToggleSound={handleToggleSound}
        lockScroll={lockScroll}
      >
        {!manifest || !profile ? (
          <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
            {manifestError ? (
              <div className="max-w-sm space-y-4 rounded-[var(--radius-lg)] border border-danger/35 bg-surface p-6">
                <p className="text-sm font-semibold text-ink">{manifestError}</p>
                <button
                  type="button"
                  onClick={() => void fetchManifest()}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-accent px-4 text-sm font-bold text-[#171614]"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>Tentar novamente</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <Loader2 className="h-8 w-8 animate-spin text-accent" />
                <span className="text-sm font-medium text-ink-secondary">
                  Preparando puzzles...
                </span>
              </div>
            )}
          </div>
        ) : route === 'ranked' ? (
          <RankedView
            manifest={manifest}
            profile={profile}
            profileCtrl={profileCtrl}
            onNotifyActivity={authCtrl.notifyActivity}
          />
        ) : (
          <Suspense fallback={<ViewLoadingFallback />}>
            {route === 'rush' ? (
              <RushView
                manifest={manifest}
                profile={profile}
                profileCtrl={profileCtrl}
                onNotifyActivity={authCtrl.notifyActivity}
                onHudUpdate={setRushHud}
              />
            ) : route === 'themes' ? (
              <ThemesView
                manifest={manifest}
                profile={profile}
                profileCtrl={profileCtrl}
                dueMistakesCount={profileCtrl.dueMistakesCount}
                onOpenReview={() => handleNavigate('review')}
                onNotifyActivity={authCtrl.notifyActivity}
              />
            ) : route === 'daily' ? (
              <DailyView
                manifest={manifest}
                profile={profile}
                profileCtrl={profileCtrl}
                onNotifyActivity={authCtrl.notifyActivity}
              />
            ) : (
              <ReviewView
                manifest={manifest}
                profile={profile}
                profileCtrl={profileCtrl}
                onNotifyActivity={authCtrl.notifyActivity}
              />
            )}
          </Suspense>
        )}
      </AppShell>

      <Suspense fallback={null}>
        {authModal.open && profile && (
          <AuthModal
            initialTab={authModal.tab}
            isGuest={profile.isGuest}
            guestSolvedCount={profile.totalSolved}
            onLogin={authCtrl.login}
            onRegister={authCtrl.register}
            onClose={() => setAuthModal((prev) => ({ ...prev, open: false }))}
          />
        )}

        {profileModalOpen && profile && (
          <ProfileModal
            profile={profile}
            isAuthenticated={isAuthenticated}
            syncStatus={authCtrl.syncStatus}
            canInstallPwa={pwaInstall.canInstall}
            onInstallPwa={pwaInstall.install}
            onSyncNow={authCtrl.syncNow}
            onUpdatePreferences={handleUpdatePreferences}
            onOpenAuth={(tab) => setAuthModal({ open: true, tab })}
            onLogout={authCtrl.logout}
            onClose={() => setProfileModalOpen(false)}
          />
        )}
      </Suspense>

      <PwaUpdateToast />
    </>
  );
}

export default App;
