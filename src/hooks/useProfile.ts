import { useCallback, useEffect, useRef, useState } from 'react';
import { soundManager } from '@/audio/sound-manager';
import { getDueMistakes } from '@/core';
import {
  getOrCreateActiveProfile,
  loadMistakes,
  loadSeenSet,
  markPuzzleSeen,
  saveAttempt,
  saveProfile,
  upsertMistake,
} from '@/storage';
import type {
  BoardTheme,
  MistakeEntry,
  PlayerPreferences,
  PlayerProfile,
  PuzzleAttempt,
} from '@/types';

export interface ProfileController {
  profile: PlayerProfile | null;
  profileRef: React.MutableRefObject<PlayerProfile | null>;
  isReady: boolean;
  seenSetRef: React.MutableRefObject<Set<string>>;
  dueMistakesCount: number;
  replaceProfile: (next: PlayerProfile, persist?: boolean, touchUpdatedAt?: boolean) => Promise<PlayerProfile>;
  updateProfile: (
    updater: (prev: PlayerProfile) => PlayerProfile,
    touchUpdatedAt?: boolean,
  ) => Promise<PlayerProfile | null>;
  updatePreferences: (patch: Partial<PlayerPreferences>) => Promise<void>;
  setBoardTheme: (theme: BoardTheme) => Promise<void>;
  recordSeen: (puzzleId: string, status: 'solved' | 'failed') => Promise<void>;
  saveMistake: (entry: MistakeEntry) => Promise<void>;
  recordAttempt: (attempt: PuzzleAttempt) => Promise<void>;
  refreshDueMistakesCount: () => Promise<number>;
  reloadSeenSet: (profileId: string) => Promise<Set<string>>;
}

export function useProfile(datasetVersion: string = ''): ProfileController {
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [dueMistakesCount, setDueMistakesCount] = useState(0);

  const profileRef = useRef<PlayerProfile | null>(null);
  const seenSetRef = useRef<Set<string>>(new Set());

  const applyThemeAndSound = useCallback((p: PlayerProfile) => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-board-theme', p.preferences.boardTheme);
    }
    soundManager.setEnabled(p.preferences.soundEnabled);
  }, []);

  const refreshDueMistakesCount = useCallback(async (overrideId?: string): Promise<number> => {
    const id = overrideId ?? profileRef.current?.id;
    if (!id) {
      setDueMistakesCount(0);
      return 0;
    }
    try {
      const mistakes = await loadMistakes(id);
      const due = getDueMistakes(mistakes, Date.now()).length;
      setDueMistakesCount(due);
      return due;
    } catch {
      return 0;
    }
  }, []);

  const reloadSeenSet = useCallback(async (profileId: string): Promise<Set<string>> => {
    try {
      const set = await loadSeenSet(profileId);
      seenSetRef.current = set;
      return set;
    } catch {
      seenSetRef.current = new Set();
      return seenSetRef.current;
    }
  }, []);

  const datasetVersionRef = useRef(datasetVersion);
  datasetVersionRef.current = datasetVersion;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const active = await getOrCreateActiveProfile(datasetVersionRef.current);
        if (cancelled) {
          return;
        }
        profileRef.current = active;
        setProfile(active);
        applyThemeAndSound(active);
        const [seen] = await Promise.all([
          loadSeenSet(active.id),
          refreshDueMistakesCount(active.id),
        ]);
        if (!cancelled) {
          seenSetRef.current = seen;
        }
      } finally {
        if (!cancelled) {
          setIsReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyThemeAndSound, refreshDueMistakesCount]);

  // Backfill datasetVersion once the manifest finishes loading without re-reading IndexedDB stores.
  useEffect(() => {
    if (!isReady || !datasetVersion) {
      return;
    }
    const current = profileRef.current;
    if (current && !current.datasetVersion) {
      const updated = { ...current, datasetVersion };
      profileRef.current = updated;
      setProfile(updated);
      void saveProfile(updated, false);
    }
  }, [datasetVersion, isReady]);

  useEffect(() => {
    if (profile) {
      applyThemeAndSound(profile);
    }
  }, [profile, applyThemeAndSound]);

  const replaceProfile = useCallback(
    async (
      next: PlayerProfile,
      persist: boolean = false,
      touchUpdatedAt: boolean = true,
    ): Promise<PlayerProfile> => {
      const finalProfile = persist ? await saveProfile(next, touchUpdatedAt) : next;
      const switchedId = profileRef.current?.id !== finalProfile.id;
      profileRef.current = finalProfile;
      setProfile(finalProfile);
      applyThemeAndSound(finalProfile);
      if (switchedId) {
        await Promise.all([
          reloadSeenSet(finalProfile.id),
          refreshDueMistakesCount(finalProfile.id),
        ]);
      } else {
        void Promise.all([
          reloadSeenSet(finalProfile.id),
          refreshDueMistakesCount(finalProfile.id),
        ]);
      }
      return finalProfile;
    },
    [applyThemeAndSound, refreshDueMistakesCount, reloadSeenSet],
  );

  const updateProfile = useCallback(
    async (
      updater: (prev: PlayerProfile) => PlayerProfile,
      touchUpdatedAt: boolean = true,
    ): Promise<PlayerProfile | null> => {
      const current = profileRef.current;
      if (!current) {
        return null;
      }
      const next = updater(current);
      const saved = await saveProfile(next, touchUpdatedAt);
      profileRef.current = saved;
      setProfile(saved);
      applyThemeAndSound(saved);
      return saved;
    },
    [applyThemeAndSound],
  );

  const updatePreferences = useCallback(
    async (patch: Partial<PlayerPreferences>) => {
      await updateProfile((prev) => ({
        ...prev,
        preferences: {
          ...prev.preferences,
          ...patch,
        },
      }));
    },
    [updateProfile],
  );

  const setBoardTheme = useCallback(
    async (boardTheme: BoardTheme) => {
      await updatePreferences({ boardTheme });
    },
    [updatePreferences],
  );

  const recordSeen = useCallback(async (puzzleId: string, status: 'solved' | 'failed') => {
    const current = profileRef.current;
    if (!current) {
      return;
    }
    seenSetRef.current.add(puzzleId);
    await markPuzzleSeen(current.id, puzzleId, status);
  }, []);

  const saveMistake = useCallback(
    async (entry: MistakeEntry) => {
      const current = profileRef.current;
      if (!current) {
        return;
      }
      await upsertMistake(current.id, entry);
      await refreshDueMistakesCount(current.id);
    },
    [refreshDueMistakesCount],
  );

  const recordAttempt = useCallback(async (attempt: PuzzleAttempt) => {
    await saveAttempt(attempt);
  }, []);

  return {
    profile,
    profileRef,
    isReady,
    seenSetRef,
    dueMistakesCount,
    replaceProfile,
    updateProfile,
    updatePreferences,
    setBoardTheme,
    recordSeen,
    saveMistake,
    recordAttempt,
    refreshDueMistakesCount,
    reloadSeenSet,
  };
}
