import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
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
  profileRef: RefObject<PlayerProfile | null>;
  isReady: boolean;
  seenSetRef: RefObject<Set<string>>;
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
  const persistQueueRef = useRef<Promise<unknown>>(Promise.resolve());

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
  }, [refreshDueMistakesCount]);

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
      const prev = profileRef.current;
      const switchedId = prev?.id !== next.id;
      const stamped: PlayerProfile =
        persist && touchUpdatedAt
          ? { ...next, updatedAt: Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1) }
          : next;

      profileRef.current = stamped;
      setProfile(stamped);

      if (persist) {
        const writeOp = persistQueueRef.current
          .catch(() => {})
          .then(() => saveProfile(stamped, false));
        persistQueueRef.current = writeOp;
        await writeOp;
      }

      if (switchedId) {
        await Promise.all([
          reloadSeenSet(stamped.id),
          refreshDueMistakesCount(stamped.id),
        ]);
      } else {
        void Promise.all([
          reloadSeenSet(stamped.id),
          refreshDueMistakesCount(stamped.id),
        ]);
      }
      return stamped;
    },
    [refreshDueMistakesCount, reloadSeenSet],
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
      const rawNext = updater(current);
      const stamped: PlayerProfile = touchUpdatedAt
        ? { ...rawNext, updatedAt: Math.max(Date.now(), current.updatedAt + 1) }
        : rawNext;

      profileRef.current = stamped;
      setProfile(stamped);

      const writeOp = persistQueueRef.current
        .catch(() => {})
        .then(() => saveProfile(stamped, false));
      persistQueueRef.current = writeOp;
      await writeOp;
      return stamped;
    },
    [],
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
