import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Heart, Infinity as InfinityIcon, Play, RotateCcw, Trophy, Zap } from 'lucide-react';
import { playSound } from '@/audio/sound-manager';
import {
  adjacentBuckets,
  getRushTargetRating,
  hydratePuzzle,
  pickNextFromBucket,
  ratingToBucketKey,
  RUSH_CONFIGS,
  shouldCountRushSolve,
} from '@/core';
import { loadBucketShard, prefetchBuckets } from '@/storage';
import { usePuzzleSession } from '@/hooks/usePuzzleSession';
import type { ProfileController } from '@/hooks/useProfile';
import type {
  DatasetManifest,
  PlayerProfile,
  RushRunSummary,
  RushVariant,
} from '@/types';
import { PuzzleWorkspace } from '../shared/PuzzleWorkspace';

export interface RushViewProps {
  manifest: DatasetManifest;
  profile: PlayerProfile;
  profileCtrl: ProfileController;
  onNotifyActivity: (delta?: number) => void;
  onHudUpdate?: (hud: { active: boolean; score: number; lives: number; timeLabel: string } | null) => void;
}

type RushScreen = 'start' | 'playing' | 'summary';

const VARIANT_CARDS: Array<{
  variant: RushVariant;
  title: string;
  subtitle: string;
  icon: typeof Zap;
}> = [
  { variant: '3m', title: '3 min', subtitle: 'Rápido e intenso', icon: Clock },
  { variant: '5m', title: '5 min', subtitle: 'Equilíbrio ideal', icon: Zap },
  { variant: 'survival', title: 'Sobrevivência', subtitle: 'Sem limite de tempo', icon: InfinityIcon },
];

function formatTimer(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}

export function RushView({
  manifest,
  profile,
  profileCtrl,
  onNotifyActivity,
  onHudUpdate,
}: RushViewProps) {
  const [screen, setScreen] = useState<RushScreen>('start');
  const [variant, setVariant] = useState<RushVariant>('3m');
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [remainingMs, setRemainingMs] = useState<number>(180_000);
  const [loadingPuzzle, setLoadingPuzzle] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [summary, setSummary] = useState<RushRunSummary | null>(null);
  const [feedbackNote, setFeedbackNote] = useState<string | null>(null);

  const usedIdsRef = useRef<Set<string>>(new Set());
  const resultsRef = useRef<Array<{ puzzleId: string; rating: number; solved: boolean }>>([]);
  const scoreRef = useRef(0);
  const livesRef = useRef(3);
  const startedAtRef = useRef(0);
  const highestRatingRef = useRef(0);
  const endingRef = useRef(false);
  const nextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTickSecRef = useRef<number>(-1);
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const screenRef = useRef<RushScreen>('start');
  screenRef.current = screen;

  const clearNextTimer = useCallback(() => {
    if (nextTimerRef.current !== null) {
      clearTimeout(nextTimerRef.current);
      nextTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
      clearNextTimer();
      onHudUpdate?.(null);
    };
  }, [clearNextTimer, onHudUpdate]);

  const finishRun = useCallback(
    async (finalVariant: RushVariant) => {
      if (endingRef.current) {
        return;
      }
      endingRef.current = true;
      clearNextTimer();
      playSound('finish');

      const activeProfile = profileCtrl.profileRef.current ?? profile;
      const bestBefore = activeProfile.rushRecords[finalVariant] ?? 0;
      const finalScore = scoreRef.current;
      const isNewRecord = finalScore > bestBefore;

      const runSummary: RushRunSummary = {
        variant: finalVariant,
        score: finalScore,
        bestBefore,
        isNewRecord,
        livesRemaining: livesRef.current,
        elapsedMs: Date.now() - startedAtRef.current,
        highestPuzzleRating: highestRatingRef.current,
        puzzleResults: [...resultsRef.current],
      };

      if (isNewRecord) {
        await profileCtrl.updateProfile((p) => ({
          ...p,
          rushRecords: {
            ...p.rushRecords,
            [finalVariant]: finalScore,
          },
        }));
      }
      onNotifyActivity(Math.max(1, resultsRef.current.length));

      if (!mountedRef.current) {
        return;
      }
      setSummary(runSummary);
      setScreen('summary');
      onHudUpdate?.(null);
    },
    [clearNextTimer, onHudUpdate, onNotifyActivity, profile, profileCtrl],
  );

  // Sync HUD to mobile header while playing
  useEffect(() => {
    if (screen !== 'playing') {
      onHudUpdate?.(null);
      return;
    }
    const cfg = RUSH_CONFIGS[variant];
    onHudUpdate?.({
      active: true,
      score,
      lives,
      timeLabel: cfg.durationMs === null ? '∞' : formatTimer(remainingMs),
    });
  }, [lives, onHudUpdate, remainingMs, score, screen, variant]);

  // Countdown timer for timed variants
  useEffect(() => {
    if (screen !== 'playing') {
      return;
    }
    const cfg = RUSH_CONFIGS[variant];
    if (cfg.durationMs === null) {
      return;
    }

    const endAt = startedAtRef.current + cfg.durationMs;
    const interval = setInterval(() => {
      const left = endAt - Date.now();
      if (left <= 0) {
        setRemainingMs(0);
        clearInterval(interval);
        void finishRun(variant);
        return;
      }
      setRemainingMs(left);
      const sec = Math.ceil(left / 1000);
      if (sec <= 10 && sec !== lastTickSecRef.current) {
        lastTickSecRef.current = sec;
        playSound('rushTick');
      }
    }, 100);

    return () => clearInterval(interval);
  }, [finishRun, screen, variant]);

  const loadRushPuzzleRef = useRef<(k: number) => Promise<void>>(async () => {});

  const sessionCtrl = usePuzzleSession('rush', {
    onSolved: (puzzle, info) => {
      if (
        !shouldCountRushSolve(info, {
          isPlaying: screenRef.current === 'playing',
          isEnding: endingRef.current,
          lives: livesRef.current,
        })
      ) {
        return;
      }
      const nextScore = scoreRef.current + 1;
      scoreRef.current = nextScore;
      highestRatingRef.current = Math.max(highestRatingRef.current, puzzle.rating);
      resultsRef.current.push({ puzzleId: puzzle.id, rating: puzzle.rating, solved: true });
      setScore(nextScore);
      setFeedbackNote('+1 acerto!');
      void profileCtrl.recordSeen(puzzle.id, 'solved');

      clearNextTimer();
      nextTimerRef.current = setTimeout(() => {
        if (screenRef.current === 'playing' && !endingRef.current) {
          void loadRushPuzzleRef.current(nextScore);
        }
      }, 220);
    },
    onFirstError: (puzzle) => {
      if (screenRef.current !== 'playing' || endingRef.current) {
        return;
      }
      const nextLives = Math.max(0, livesRef.current - 1);
      livesRef.current = nextLives;
      resultsRef.current.push({ puzzleId: puzzle.id, rating: puzzle.rating, solved: false });
      setLives(nextLives);
      setFeedbackNote(nextLives === 0 ? 'Fim das vidas!' : 'Errou! -1 vida');
      void profileCtrl.recordSeen(puzzle.id, 'failed');

      clearNextTimer();
      if (nextLives <= 0) {
        nextTimerRef.current = setTimeout(() => {
          void finishRun(variant);
        }, 380);
      } else {
        nextTimerRef.current = setTimeout(() => {
          if (screenRef.current === 'playing' && !endingRef.current) {
            void loadRushPuzzleRef.current(scoreRef.current);
          }
        }, 420);
      }
    },
  });

  const loadRushPuzzle = useCallback(
    async (solvedCount: number) => {
      const seq = ++loadSeqRef.current;
      setLoadingPuzzle(true);
      setLoadError(null);
      setFeedbackNote(null);

      const targetRating = getRushTargetRating(solvedCount);
      const preferredBucket = ratingToBucketKey(targetRating);
      const available = Object.keys(manifest.buckets);
      const candidates = [preferredBucket, ...adjacentBuckets(preferredBucket)].filter((b) =>
        available.includes(b),
      );

      // Prefetch upcoming buckets for instant Rush transitions.
      const nextBucket = ratingToBucketKey(getRushTargetRating(solvedCount + 3));
      const laterBucket = ratingToBucketKey(getRushTargetRating(solvedCount + 6));
      prefetchBuckets(
        [nextBucket, laterBucket].filter((b) => available.includes(b)),
        manifest.version,
      );

      const seed = (profileCtrl.profileRef.current?.seed ?? profile.seed) ^ Math.floor(startedAtRef.current & 0xffff);

      try {
        for (const bucketKey of candidates) {
          let shard;
          try {
            shard = await loadBucketShard(bucketKey, manifest.version);
          } catch {
            continue;
          }
          if (!mountedRef.current || seq !== loadSeqRef.current || endingRef.current) {
            return;
          }
          const picked = pickNextFromBucket(
            shard.rows,
            seed,
            `rush:${bucketKey}`,
            0,
            usedIdsRef.current,
          );
          if (picked) {
            usedIdsRef.current.add(picked.row[0]);
            const puzzle = hydratePuzzle(picked.row, manifest.themes);
            sessionCtrl.loadPuzzle(puzzle, { instantSetup: true });
            setLoadingPuzzle(false);
            return;
          }
        }
        throw new Error('Sem puzzles suficientes no dataset.');
      } catch {
        if (!mountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        setLoadError('Falha ao carregar puzzles para o Rush.');
        setLoadingPuzzle(false);
      }
    },
    [manifest.buckets, manifest.themes, manifest.version, profile.seed, profileCtrl.profileRef, sessionCtrl],
  );

  loadRushPuzzleRef.current = loadRushPuzzle;

  const startRun = useCallback(
    (chosenVariant: RushVariant) => {
      clearNextTimer();
      const cfg = RUSH_CONFIGS[chosenVariant];
      endingRef.current = false;
      usedIdsRef.current = new Set();
      resultsRef.current = [];
      scoreRef.current = 0;
      livesRef.current = cfg.maxLives;
      highestRatingRef.current = 0;
      lastTickSecRef.current = -1;
      startedAtRef.current = Date.now();

      setVariant(chosenVariant);
      setScore(0);
      setLives(cfg.maxLives);
      setRemainingMs(cfg.durationMs ?? 0);
      setSummary(null);
      setFeedbackNote(null);
      setScreen('playing');

      void loadRushPuzzle(0);
    },
    [clearNextTimer, loadRushPuzzle],
  );

  if (screen === 'start') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center overflow-y-auto px-4 py-6">
        <div className="w-full max-w-lg space-y-5">
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-warn/15 text-warn">
              <Zap className="h-8 w-8" />
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-ink">Puzzle Rush</h1>
            <p className="mt-1 text-sm text-ink-secondary">
              Dificuldade progressiva. Você tem 3 vidas para ir o mais longe possível.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {VARIANT_CARDS.map((card) => {
              const Icon = card.icon;
              const best = profile.rushRecords[card.variant] ?? 0;
              return (
                <button
                  key={card.variant}
                  type="button"
                  onClick={() => startRun(card.variant)}
                  className="flex flex-col items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-surface p-4 text-center transition-all hover:border-accent hover:bg-elevated active:scale-[0.98]"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-deep text-accent">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-base font-extrabold text-ink">{card.title}</div>
                    <div className="text-xs text-ink-muted">{card.subtitle}</div>
                  </div>
                  <div className="w-full rounded-[var(--radius-sm)] bg-deep px-2 py-1.5 text-xs">
                    <span className="text-ink-muted">Recorde: </span>
                    <span className="font-mono font-bold text-accent tabular-nums">{best}</span>
                  </div>
                  <span className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-[var(--radius-sm)] bg-accent px-3 text-xs font-extrabold text-[#171614]">
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Jogar
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (screen === 'summary' && summary) {
    const label =
      summary.variant === '3m'
        ? '3 min'
        : summary.variant === '5m'
          ? '5 min'
          : 'Sobrevivência';
    return (
      <div className="flex h-full w-full flex-col items-center justify-center overflow-y-auto px-4 py-6">
        <div className="w-full max-w-md space-y-5 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-surface p-6 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/15 text-accent">
            <Trophy className="h-8 w-8" />
          </div>

          <div>
            <h1 className="text-xl font-extrabold text-ink">Fim da corrida — {label}</h1>
            {summary.isNewRecord && (
              <p className="mt-1 text-xs font-bold text-warn">Novo recorde pessoal!</p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-[var(--radius-sm)] bg-deep p-3">
              <div className="text-2xl font-extrabold text-accent tabular-nums">{summary.score}</div>
              <div className="text-[11px] text-ink-muted">Pontos</div>
            </div>
            <div className="rounded-[var(--radius-sm)] bg-deep p-3">
              <div className="text-2xl font-extrabold text-ink tabular-nums">
                {Math.max(summary.score, summary.bestBefore)}
              </div>
              <div className="text-[11px] text-ink-muted">Recorde</div>
            </div>
            <div className="rounded-[var(--radius-sm)] bg-deep p-3">
              <div className="text-2xl font-extrabold text-ink tabular-nums">
                {summary.highestPuzzleRating || '—'}
              </div>
              <div className="text-[11px] text-ink-muted">Maior rating</div>
            </div>
          </div>

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => startRun(summary.variant)}
              className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-accent px-4 text-sm font-extrabold text-[#171614]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Jogar novamente</span>
            </button>
            <button
              type="button"
              onClick={() => setScreen('start')}
              className="flex min-h-[46px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-deep px-4 text-sm font-bold text-ink hover:bg-elevated"
            >
              Modos
            </button>
          </div>
        </div>
      </div>
    );
  }

  const cfg = RUSH_CONFIGS[variant];
  const isUrgent = cfg.durationMs !== null && remainingMs <= 10_000;

  const panelHeader = (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Zap className="h-5 w-5 text-warn" />
          <h1 className="text-base font-extrabold text-ink">
            Rush {variant === 'survival' ? 'Sobrevivência' : variant}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void finishRun(variant)}
          className="rounded-[var(--radius-sm)] px-2 py-1 text-xs font-semibold text-ink-muted hover:bg-deep hover:text-danger"
        >
          Encerrar
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-[var(--radius-sm)] bg-deep p-2.5 text-center">
          <div className="text-2xl font-extrabold text-accent tabular-nums">{score}</div>
          <div className="text-[10px] text-ink-muted">Acertos</div>
        </div>
        <div className="rounded-[var(--radius-sm)] bg-deep p-2.5 text-center">
          <div
            className={`text-xl font-extrabold font-mono tabular-nums ${
              isUrgent ? 'text-danger animate-pulse' : 'text-ink'
            }`}
          >
            {cfg.durationMs === null ? '∞' : formatTimer(remainingMs)}
          </div>
          <div className="text-[10px] text-ink-muted">Tempo</div>
        </div>
        <div className="flex flex-col items-center justify-center rounded-[var(--radius-sm)] bg-deep p-2.5">
          <div className="flex items-center gap-1">
            {[0, 1, 2].map((i) => (
              <Heart
                key={i}
                className={`h-4 w-4 ${
                  i < lives ? 'fill-danger text-danger' : 'text-ink-muted/30'
                }`}
              />
            ))}
          </div>
          <div className="mt-1 text-[10px] text-ink-muted">Vidas</div>
        </div>
      </div>
    </div>
  );

  const mobileSubHeader = (
    <div className="flex items-center justify-between gap-2 px-1 pb-0.5">
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-warn">
        <Zap className="h-3.5 w-3.5" />
        <span>Rush {variant === 'survival' ? 'Sobrevivência' : variant}</span>
      </span>
      <button
        type="button"
        onClick={() => void finishRun(variant)}
        className="rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-semibold text-ink-secondary hover:bg-surface hover:text-danger"
      >
        Encerrar
      </button>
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
      onNext={() => void loadRushPuzzle(scoreRef.current)}
      onStepBack={sessionCtrl.handleStepBack}
      onStepForward={sessionCtrl.handleStepForward}
      loading={loadingPuzzle}
      loadError={loadError}
      onRetryLoad={() => void loadRushPuzzle(scoreRef.current)}
      statusNote={feedbackNote}
      showNextButton={false}
      allowRetry={false}
      hideHintAndSolution={true}
      panelHeader={panelHeader}
      mobileSubHeader={mobileSubHeader}
    />
  );
}
