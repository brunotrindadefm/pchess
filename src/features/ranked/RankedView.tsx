import { useCallback, useEffect, useRef, useState } from 'react';
import { Flame, Trophy } from 'lucide-react';
import {
  adjacentBuckets,
  hydratePuzzle,
  pickBucketForRating,
  pickNextFromBucket,
  ratingToBucketKey,
  recordMistakeEntry,
  updateGlicko2,
} from '@/core';
import { getMistakeRecord, loadBucketShard } from '@/storage';
import { usePuzzleSession, type FirstErrorInfo } from '@/hooks/usePuzzleSession';
import type { ProfileController } from '@/hooks/useProfile';
import type {
  CompactPuzzleRow,
  DatasetManifest,
  PlayerProfile,
  Puzzle,
} from '@/types';
import { PuzzleWorkspace, type SessionHistoryDot } from '../shared/PuzzleWorkspace';

export interface RankedViewProps {
  manifest: DatasetManifest;
  profile: PlayerProfile;
  profileCtrl: ProfileController;
  onNotifyActivity: (delta?: number) => void;
}

export function RankedView({
  manifest,
  profile,
  profileCtrl,
  onNotifyActivity,
}: RankedViewProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ratingDelta, setRatingDelta] = useState<number | null>(null);
  const [recentResults, setRecentResults] = useState<SessionHistoryDot[]>([]);
  const [autoAdvanceActive, setAutoAdvanceActive] = useState(false);

  const currentRowRef = useRef<CompactPuzzleRow | null>(null);
  const autoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ratedHandledRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (autoTimerRef.current !== null) {
        clearTimeout(autoTimerRef.current);
      }
    };
  }, []);

  const cancelAutoAdvance = useCallback(() => {
    if (autoTimerRef.current !== null) {
      clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    setAutoAdvanceActive(false);
  }, []);

  const loadNextRef = useRef<() => Promise<void>>(async () => {});

  const handleFirstError = useCallback(
    async (puzzle: Puzzle, info: FirstErrorInfo) => {
      cancelAutoAdvance();
      const activeProfile = profileCtrl.profileRef.current;
      if (!activeProfile) {
        return;
      }

      if (ratedHandledRef.current !== puzzle.id) {
        ratedHandledRef.current = puzzle.id;
        const now = Date.now();
        const before = activeProfile.glicko.rating;
        const nextGlicko = updateGlicko2(activeProfile.glicko, puzzle.rating, puzzle.rd, 0, now);
        const delta = Math.round(nextGlicko.rating) - Math.round(before);
        setRatingDelta(delta);
        setRecentResults((prev) => [...prev.slice(-11), { id: puzzle.id, solved: false, rating: puzzle.rating }]);

        await profileCtrl.recordSeen(puzzle.id, 'failed');
        await profileCtrl.updateProfile((p) => ({
          ...p,
          glicko: nextGlicko,
          streak: 0,
          totalAttempted: p.totalAttempted + 1,
        }));

        try {
          const existing = (await getMistakeRecord(activeProfile.id, puzzle.id)) ?? undefined;
          const entry = recordMistakeEntry(
            existing,
            puzzle,
            now,
            false,
            currentRowRef.current ?? undefined,
          );
          await profileCtrl.saveMistake(entry);
        } catch {
          // Non-fatal if IndexedDB mistake lookup fails.
        }

        void profileCtrl.recordAttempt({
          id: `${puzzle.id}-${now}`,
          profileId: activeProfile.id,
          puzzleId: puzzle.id,
          mode: 'ranked',
          result: info.reason,
          movesPlayed: info.movesPlayed,
          timeMs: info.elapsedMs,
          puzzleRating: puzzle.rating,
          ratingBefore: before,
          ratingAfter: nextGlicko.rating,
          createdAt: now,
        });

        onNotifyActivity(1);
      }
    },
    [cancelAutoAdvance, onNotifyActivity, profileCtrl],
  );

  const handleSolved = useCallback(
    async (puzzle: Puzzle, info: { clean: boolean; elapsedMs: number; movesPlayed: string[] }) => {
      const activeProfile = profileCtrl.profileRef.current;
      if (!activeProfile) {
        return;
      }

      if (info.clean && ratedHandledRef.current !== puzzle.id) {
        ratedHandledRef.current = puzzle.id;
        const now = Date.now();
        const before = activeProfile.glicko.rating;
        const nextGlicko = updateGlicko2(activeProfile.glicko, puzzle.rating, puzzle.rd, 1, now);
        const delta = Math.round(nextGlicko.rating) - Math.round(before);
        setRatingDelta(delta);
        setRecentResults((prev) => [...prev.slice(-11), { id: puzzle.id, solved: true, rating: puzzle.rating }]);

        await profileCtrl.recordSeen(puzzle.id, 'solved');
        const updated = await profileCtrl.updateProfile((p) => {
          const nextStreak = p.streak + 1;
          return {
            ...p,
            glicko: nextGlicko,
            streak: nextStreak,
            bestStreak: Math.max(p.bestStreak, nextStreak),
            totalSolved: p.totalSolved + 1,
            totalAttempted: p.totalAttempted + 1,
          };
        });

        void profileCtrl.recordAttempt({
          id: `${puzzle.id}-${now}`,
          profileId: activeProfile.id,
          puzzleId: puzzle.id,
          mode: 'ranked',
          result: 'solved',
          movesPlayed: info.movesPlayed,
          timeMs: info.elapsedMs,
          puzzleRating: puzzle.rating,
          ratingBefore: before,
          ratingAfter: nextGlicko.rating,
          createdAt: now,
        });

        onNotifyActivity(1);

        if (updated?.preferences.autoAdvance) {
          const delay = Math.max(300, updated.preferences.autoAdvanceDelayMs || 900);
          setAutoAdvanceActive(true);
          autoTimerRef.current = setTimeout(() => {
            autoTimerRef.current = null;
            if (mountedRef.current) {
              setAutoAdvanceActive(false);
              void loadNextRef.current();
            }
          }, delay);
        }
      }
    },
    [onNotifyActivity, profileCtrl],
  );

  const sessionCtrl = usePuzzleSession('ranked', {
    onFirstError: (puzzle, info) => {
      void handleFirstError(puzzle, info);
    },
    onSolved: (puzzle, info) => {
      void handleSolved(puzzle, info);
    },
  });

  const loadNext = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    cancelAutoAdvance();
    setLoading(true);
    setLoadError(null);
    setRatingDelta(null);
    ratedHandledRef.current = null;

    const activeProfile = profileCtrl.profileRef.current ?? profile;
    const preferredBucket = pickBucketForRating(activeProfile.glicko.rating);
    const availableBuckets = Object.keys(manifest.buckets);
    const candidates = [preferredBucket, ...adjacentBuckets(preferredBucket)].filter((key) =>
      availableBuckets.includes(key),
    );

    if (candidates.length === 0) {
      candidates.push(ratingToBucketKey(activeProfile.glicko.rating));
    }

    try {
      for (const bucketKey of candidates) {
        let shard;
        try {
          shard = await loadBucketShard(bucketKey, manifest.version);
        } catch {
          continue;
        }
        if (!mountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        const startCursor = activeProfile.bucketCursors[bucketKey] ?? 0;
        const picked = pickNextFromBucket(
          shard.rows,
          activeProfile.seed,
          bucketKey,
          startCursor,
          profileCtrl.seenSetRef.current,
        );
        if (picked) {
          currentRowRef.current = picked.row;
          const puzzle = hydratePuzzle(picked.row, manifest.themes);

          await profileCtrl.updateProfile(
            (p) => ({
              ...p,
              bucketCursors: {
                ...p.bucketCursors,
                [bucketKey]: picked.nextCursor,
              },
            }),
            true,
          );

          if (mountedRef.current && seq === loadSeqRef.current) {
            sessionCtrl.loadPuzzle(puzzle);
            setLoading(false);
          }
          return;
        }
      }

      // All buckets exhausted: wrap around from preferred bucket and advance its cursor modulo length.
      const fallbackKey = candidates[0];
      const shard = await loadBucketShard(fallbackKey, manifest.version);
      if (!mountedRef.current || seq !== loadSeqRef.current) {
        return;
      }
      if (shard.rows.length === 0) {
        throw new Error('Nenhum puzzle disponível no momento.');
      }
      const fallbackCursor = (activeProfile.bucketCursors[fallbackKey] ?? 0) % shard.rows.length;
      const picked = pickNextFromBucket(
        shard.rows,
        activeProfile.seed,
        fallbackKey,
        fallbackCursor,
        new Set(),
      );
      if (!picked) {
        throw new Error('Nenhum puzzle disponível no momento.');
      }
      currentRowRef.current = picked.row;
      const puzzle = hydratePuzzle(picked.row, manifest.themes);
      await profileCtrl.updateProfile(
        (p) => ({
          ...p,
          bucketCursors: {
            ...p.bucketCursors,
            [fallbackKey]: picked.nextCursor % shard.rows.length,
          },
        }),
        true,
      );
      if (mountedRef.current && seq === loadSeqRef.current) {
        sessionCtrl.loadPuzzle(puzzle);
        setLoading(false);
      }
    } catch {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoadError('Não foi possível carregar o próximo puzzle. Verifique sua conexão.');
        setLoading(false);
      }
    }
  }, [cancelAutoAdvance, manifest.buckets, manifest.themes, manifest.version, profile, profileCtrl, sessionCtrl]);

  loadNextRef.current = loadNext;

  useEffect(() => {
    void loadNext();
    // Load initial ranked puzzle once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const panelHeader = (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Trophy className="h-5 w-5 text-accent" />
          <h1 className="text-base font-extrabold text-ink">Ranqueado</h1>
        </div>
        <span className="rounded-full bg-elevated px-2 py-0.5 text-[11px] font-mono text-ink-muted tabular-nums">
          RD {Math.round(profile.glicko.rd)}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-[var(--radius-sm)] bg-deep p-2.5 text-center">
          <div className="text-xl font-extrabold text-accent tabular-nums">
            {Math.round(profile.glicko.rating)}
          </div>
          <div className="text-[10px] font-medium text-ink-muted">Rating</div>
        </div>
        <div className="rounded-[var(--radius-sm)] bg-deep p-2.5 text-center">
          <div className="flex items-center justify-center gap-1 text-xl font-extrabold text-warn tabular-nums">
            <Flame className="h-4 w-4" />
            <span>{profile.streak}</span>
          </div>
          <div className="text-[10px] font-medium text-ink-muted">Sequência</div>
        </div>
        <div className="rounded-[var(--radius-sm)] bg-deep p-2.5 text-center">
          <div className="text-xl font-extrabold text-ink tabular-nums">
            {profile.bestStreak}
          </div>
          <div className="text-[10px] font-medium text-ink-muted">Recorde</div>
        </div>
      </div>
    </div>
  );

  return (
    <PuzzleWorkspace
      session={sessionCtrl.session}
      boardTheme={profile.preferences.boardTheme}
      showCoordinates={profile.preferences.showCoordinates}
      hintSquare={sessionCtrl.hintSquare}
      hintArrow={sessionCtrl.hintArrow}
      pendingPromotion={sessionCtrl.pendingPromotion}
      onMoveAttempt={(from, to) => sessionCtrl.attemptMove(from, to)}
      onSubmitPromotion={sessionCtrl.submitPromotion}
      onCancelPromotion={sessionCtrl.cancelPromotion}
      onHint={sessionCtrl.handleHint}
      onRetry={sessionCtrl.handleRetry}
      onRevealSolution={sessionCtrl.handleRevealSolution}
      onNext={() => void loadNext()}
      onStepBack={sessionCtrl.handleStepBack}
      onStepForward={sessionCtrl.handleStepForward}
      loading={loading}
      loadError={loadError}
      onRetryLoad={() => void loadNext()}
      ratingDelta={ratingDelta}
      autoAdvanceActive={autoAdvanceActive}
      autoAdvanceDurationMs={profile.preferences.autoAdvanceDelayMs || 900}
      onCancelAutoAdvance={cancelAutoAdvance}
      autoAdvanceToggle={{
        enabled: profile.preferences.autoAdvance,
        onToggle: () => {
          void profileCtrl.updatePreferences({ autoAdvance: !profile.preferences.autoAdvance });
          onNotifyActivity(0);
        },
      }}
      recentResults={recentResults}
      panelHeader={panelHeader}
    />
  );
}
