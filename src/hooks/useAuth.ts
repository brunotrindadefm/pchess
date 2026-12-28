import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyServerSyncSnapshot,
  authLogin,
  authLogout,
  authMe,
  authRegister,
  chunkSyncDeltas,
  createGuestProfile,
  createSyncScheduler,
  exportGuestMigrationBundle,
  getDeltasSince,
  saveProfile,
  SYNC_MAX_ITEMS_PER_PUSH,
  SyncApiError,
  syncPull,
  syncPush,
  type SyncScheduler,
} from '@/storage';
import type {
  AuthState,
  InitialRatingOption,
  PlayerProfile,
  SyncStatus,
} from '@/types';
import type { ProfileController } from './useProfile';

export function formatAuthErrorPt(error: unknown): string {
  if (error instanceof SyncApiError) {
    if (error.status === 401) {
      return 'Apelido ou senha inválidos.';
    }
    if (error.status === 409) {
      return 'Esse apelido já está em uso. Escolha outro.';
    }
    if (error.status === 429) {
      return 'Muitas tentativas em sequência. Aguarde alguns segundos e tente novamente.';
    }
    if (error.status === 400) {
      return error.message || 'Dados inválidos. Verifique apelido e senha.';
    }
    if (error.status >= 500) {
      return 'Servidor indisponível no momento. Seu progresso local continua salvo.';
    }
    return error.message;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Sem conexão com a internet. Continue treinando offline.';
  }
  return 'Não foi possível conectar ao servidor agora.';
}

export interface AuthController {
  authState: AuthState;
  syncStatus: SyncStatus;
  login: (params: { nickname: string; password: string; rememberMe: boolean }) => Promise<void>;
  register: (params: {
    nickname: string;
    password: string;
    initialRating: InitialRatingOption;
    rememberMe: boolean;
  }) => Promise<void>;
  logout: () => Promise<void>;
  syncNow: () => Promise<void>;
  notifyActivity: (puzzlesCompletedDelta?: number) => void;
}

export function useAuth(
  profileCtrl: ProfileController,
  datasetVersion: string = '',
): AuthController {
  const [authState, setAuthState] = useState<AuthState>({
    status: 'loading',
    user: null,
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'idle',
  );

  const schedulerRef = useRef<SyncScheduler | null>(null);
  const profileRef = profileCtrl.profileRef;
  const replaceProfile = profileCtrl.replaceProfile;

  // Create and manage the sync scheduler lifecycle.
  useEffect(() => {
    const scheduler = createSyncScheduler({
      getProfile: () => profileRef.current,
      onProfileSynced: (synced: PlayerProfile) => {
        void replaceProfile(synced, false, false);
      },
      onStatusChange: (status: SyncStatus) => {
        setSyncStatus(status);
      },
    });
    schedulerRef.current = scheduler;
    scheduler.start();

    const handleOffline = () => setSyncStatus('offline');

    if (typeof window !== 'undefined') {
      window.addEventListener('offline', handleOffline);
    }

    return () => {
      scheduler.stop();
      schedulerRef.current = null;
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', handleOffline);
      }
    };
  }, [profileRef, replaceProfile]);

  // Background session restore on boot (never blocks local gameplay).
  useEffect(() => {
    if (!profileCtrl.isReady) {
      return;
    }

    let cancelled = false;
    (async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (!cancelled) {
          const current = profileRef.current;
          if (current && !current.isGuest) {
            setAuthState({
              status: 'authenticated',
              user: {
                id: current.id,
                nickname: current.nickname,
                createdAt: current.createdAt,
              },
            });
          } else {
            setAuthState({ status: 'guest', user: null });
          }
          setSyncStatus('offline');
        }
        return;
      }

      try {
        const me = await authMe();
        if (cancelled) {
          return;
        }
        if (!me) {
          setAuthState({ status: 'guest', user: null });
          setSyncStatus('idle');
          return;
        }

        const localProfile = profileRef.current;
        const isSameLocalProfile = Boolean(
          localProfile && !localProfile.isGuest && localProfile.id === me.profile.id,
        );

        setAuthState({ status: 'authenticated', user: me.user });
        setSyncStatus('syncing');

        if (isSameLocalProfile && localProfile) {
          const localBeforePullUpdatedAt = localProfile.updatedAt;
          const localDeltas = await getDeltasSince(localProfile.id, localProfile.lastSyncedAt);
          if (cancelled) {
            return;
          }

          const hasPendingLocalEdits =
            localProfile.updatedAt > localProfile.lastSyncedAt ||
            localDeltas.seen.length > 0 ||
            localDeltas.mistakes.length > 0;

          if (hasPendingLocalEdits) {
            await schedulerRef.current?.flushNow();
            return;
          }

          const pull = await syncPull(localProfile.lastSyncedAt);
          if (cancelled) {
            return;
          }

          const latestLocal = profileRef.current;
          if (
            latestLocal &&
            latestLocal.id === localProfile.id &&
            latestLocal.updatedAt > localBeforePullUpdatedAt
          ) {
            // User solved a puzzle or edited preferences during cold-start; push-merge instead.
            await schedulerRef.current?.flushNow();
            return;
          }

          const merged = await applyServerSyncSnapshot(pull);
          if (cancelled) {
            return;
          }
          await replaceProfile(merged, false, false);
          setSyncStatus('synced');
          return;
        }

        const pull = await syncPull(0);
        if (cancelled) {
          return;
        }
        const merged = await applyServerSyncSnapshot(pull);
        if (cancelled) {
          return;
        }
        await replaceProfile(merged, false, false);
        setSyncStatus('synced');
      } catch {
        if (!cancelled) {
          const current = profileRef.current;
          if (current && !current.isGuest) {
            setAuthState({
              status: 'authenticated',
              user: {
                id: current.id,
                nickname: current.nickname,
                createdAt: current.createdAt,
              },
            });
          } else {
            setAuthState({ status: 'guest', user: null });
          }
          setSyncStatus(
            typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // Run once when local profile becomes ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileCtrl.isReady]);

  const login = useCallback(
    async (params: { nickname: string; password: string; rememberMe: boolean }) => {
      const response = await authLogin({
        nickname: params.nickname.trim(),
        password: params.password,
        rememberMe: params.rememberMe,
      });

      const merged = await applyServerSyncSnapshot({
        profile: response.profile,
        seen: response.seen ?? [],
        mistakes: response.mistakes ?? [],
        serverTime: response.serverTime,
      });

      await replaceProfile(merged, false, false);
      setAuthState({ status: 'authenticated', user: response.user });
      setSyncStatus('synced');

      // Pull full remote deltas in case login response omitted history.
      try {
        const pull = await syncPull(0);
        const fullMerged = await applyServerSyncSnapshot(pull);
        await replaceProfile(fullMerged, false, false);
      } catch {
        // Non-blocking: user is already signed in with login snapshot.
      }
    },
    [replaceProfile],
  );

  const register = useCallback(
    async (params: {
      nickname: string;
      password: string;
      initialRating: InitialRatingOption;
      rememberMe: boolean;
    }) => {
      const current = profileRef.current;
      const guestId = current?.isGuest ? current.id : undefined;
      const bundle =
        guestId !== undefined ? await exportGuestMigrationBundle(guestId) : null;
      const hasGuestProgress =
        bundle !== null &&
        (bundle.profile.totalAttempted > 0 ||
          bundle.profile.totalSolved > 0 ||
          bundle.profile.rushRecords['3m'] > 0 ||
          bundle.profile.rushRecords['5m'] > 0 ||
          bundle.profile.rushRecords.survival > 0 ||
          Object.keys(bundle.profile.dailyCompleted).length > 0 ||
          bundle.seen.length > 0 ||
          bundle.mistakes.length > 0);
      const batches =
        hasGuestProgress && bundle
          ? chunkSyncDeltas(bundle.seen, bundle.mistakes, SYNC_MAX_ITEMS_PER_PUSH)
          : [];
      const firstBatch = batches[0] ?? { seen: [], mistakes: [] };
      const remainingBatches = batches.slice(1);

      const guestData =
        hasGuestProgress && bundle
          ? {
              profile: bundle.profile,
              seen: firstBatch.seen,
              mistakes: firstBatch.mistakes,
            }
          : undefined;

      const response = await authRegister({
        nickname: params.nickname.trim(),
        password: params.password,
        initialRating: params.initialRating,
        rememberMe: params.rememberMe,
        guestData,
      });

      const pendingSeen = remainingBatches.flatMap((b) => b.seen);
      const pendingMistakes = remainingBatches.flatMap((b) => b.mistakes);
      const hasRemaining = remainingBatches.length > 0;

      const merged = await applyServerSyncSnapshot(
        {
          profile: response.profile,
          seen: response.seen ?? [],
          mistakes: response.mistakes ?? [],
          serverTime: response.serverTime,
        },
        guestId,
        hasRemaining
          ? {
              pendingSeen,
              pendingMistakes,
              overrideLastSyncedAt: 0,
            }
          : undefined,
      );

      await replaceProfile(merged, false, false);
      setAuthState({ status: 'authenticated', user: response.user });

      if (!hasRemaining) {
        setSyncStatus('synced');
        return;
      }

      // Push remaining guest batches sequentially; if any network failure occurs,
      // lastSyncedAt stays 0 so the sync scheduler retries cleanly.
      setSyncStatus('syncing');
      try {
        let activeSnapshot: PlayerProfile = {
          ...merged,
          lastSyncedAt: response.serverTime,
        };
        let latestPush = null;
        for (const batch of remainingBatches) {
          latestPush = await syncPush({
            profile: activeSnapshot,
            seen: batch.seen,
            mistakes: batch.mistakes,
            clientSyncAt: Date.now(),
            since: activeSnapshot.lastSyncedAt,
          });
          activeSnapshot = {
            ...latestPush.profile,
            isGuest: false,
            lastSyncedAt: latestPush.serverTime,
          };
        }

        if (latestPush) {
          const finalSynced = await applyServerSyncSnapshot(latestPush);
          await replaceProfile(finalSynced, false, false);
        }
        setSyncStatus('synced');
      } catch {
        setSyncStatus(
          typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error',
        );
        schedulerRef.current?.notifyActivity(0);
      }
    },
    [profileRef, replaceProfile],
  );

  const logout = useCallback(async () => {
    try {
      await authLogout();
    } catch {
      // Clear local session even if offline.
    }
    const freshGuest = createGuestProfile(datasetVersion);
    await saveProfile(freshGuest, false);
    await replaceProfile(freshGuest, false, false);
    setAuthState({ status: 'guest', user: null });
    setSyncStatus('idle');
  }, [datasetVersion, replaceProfile]);

  const syncNow = useCallback(async () => {
    if (!schedulerRef.current) {
      return;
    }
    await schedulerRef.current.flushNow();
  }, []);

  const notifyActivity = useCallback((puzzlesCompletedDelta: number = 0) => {
    schedulerRef.current?.notifyActivity(puzzlesCompletedDelta);
  }, []);

  return {
    authState,
    syncStatus,
    login,
    register,
    logout,
    syncNow,
    notifyActivity,
  };
}
