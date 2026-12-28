import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, X } from 'lucide-react';
import { getDailyIndex, getLocalDateKey, getRecentDateKeys, hydratePuzzle } from '@/core';
import { loadDailyShard } from '@/storage';
import { usePuzzleSession } from '@/hooks/usePuzzleSession';
import type { ProfileController } from '@/hooks/useProfile';
import type { DailyShard, DatasetManifest, PlayerProfile } from '@/types';
import { PuzzleWorkspace } from '../shared/PuzzleWorkspace';

export interface DailyViewProps {
  manifest: DatasetManifest;
  profile: PlayerProfile;
  profileCtrl: ProfileController;
  onNotifyActivity: (delta?: number) => void;
}

function formatDayShort(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) {
    return dateKey;
  }
  return `${parts[2]}/${parts[1]}`;
}

export function DailyView({
  manifest,
  profile,
  profileCtrl,
  onNotifyActivity,
}: DailyViewProps) {
  const todayKey = useMemo(() => getLocalDateKey(), []);
  const recentDays = useMemo(() => getRecentDateKeys(7).reverse(), []);

  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);
  const [shard, setShard] = useState<DailyShard | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const selectedDateRef = useRef(selectedDateKey);
  selectedDateRef.current = selectedDateKey;

  const sessionCtrl = usePuzzleSession('daily', {
    onSolved: (puzzle, info) => {
      const dateKey = selectedDateRef.current;
      const existing = profileCtrl.profileRef.current?.dailyCompleted[dateKey];
      if (!existing && info.clean) {
        void profileCtrl.recordSeen(puzzle.id, 'solved');
        void profileCtrl.updateProfile((p) => ({
          ...p,
          totalSolved: p.totalSolved + 1,
          totalAttempted: p.totalAttempted + 1,
          dailyCompleted: {
            ...p.dailyCompleted,
            [dateKey]: 'solved',
          },
        }));
        onNotifyActivity(1);
      }
    },
    onFirstError: (puzzle) => {
      const dateKey = selectedDateRef.current;
      const existing = profileCtrl.profileRef.current?.dailyCompleted[dateKey];
      if (!existing) {
        void profileCtrl.recordSeen(puzzle.id, 'failed');
        void profileCtrl.updateProfile((p) => ({
          ...p,
          totalAttempted: p.totalAttempted + 1,
          dailyCompleted: {
            ...p.dailyCompleted,
            [dateKey]: 'failed',
          },
        }));
        onNotifyActivity(1);
      }
    },
  });

  const fetchShard = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const loaded = await loadDailyShard(manifest.version);
      if (loaded.rows.length > 0) {
        const idx = getDailyIndex(loaded.epochDate, selectedDateRef.current, loaded.rows.length);
        const puzzle = hydratePuzzle(loaded.rows[idx], manifest.themes);
        sessionCtrl.loadPuzzle(puzzle);
      }
      setShard(loaded);
      setLoading(false);
    } catch {
      setLoadError('Não foi possível carregar o Puzzle do Dia.');
      setLoading(false);
    }
  }, [manifest.themes, manifest.version, sessionCtrl]);

  useEffect(() => {
    void fetchShard();
    // Load daily shard once when manifest version changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest.version]);

  useEffect(() => {
    if (!shard || shard.rows.length === 0) {
      return;
    }
    const idx = getDailyIndex(shard.epochDate, selectedDateKey, shard.rows.length);
    const row = shard.rows[idx];
    if (sessionCtrl.session.puzzle?.id === row[0]) {
      return;
    }
    const puzzle = hydratePuzzle(row, manifest.themes);
    sessionCtrl.loadPuzzle(puzzle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shard, selectedDateKey, manifest.themes]);

  const currentDayStatus = profile.dailyCompleted[selectedDateKey];

  const dayStrip = (
    <div className="grid grid-cols-7 gap-1">
      {recentDays.map((dayKey) => {
        const status = profile.dailyCompleted[dayKey];
        const isSelected = dayKey === selectedDateKey;
        const isToday = dayKey === todayKey;
        return (
          <button
            key={dayKey}
            type="button"
            onClick={() => setSelectedDateKey(dayKey)}
            aria-pressed={isSelected}
            className={`flex flex-col items-center justify-center rounded-[var(--radius-sm)] border py-1 text-[10px] font-semibold transition-colors ${
              isSelected
                ? 'border-accent bg-accent/15 text-ink'
                : 'border-[var(--border-subtle)] bg-deep text-ink-secondary hover:text-ink'
            }`}
          >
            <span className="tabular-nums">{isToday ? 'Hoje' : formatDayShort(dayKey)}</span>
            <span className="mt-0.5 flex h-3.5 w-3.5 items-center justify-center">
              {status === 'solved' ? (
                <Check className="h-3.5 w-3.5 text-accent" />
              ) : status === 'failed' ? (
                <X className="h-3.5 w-3.5 text-danger" />
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-ink-muted/50" />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );

  const panelHeader = (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-5 w-5 text-accent" />
          <h1 className="text-base font-extrabold text-ink">Puzzle do Dia</h1>
        </div>
        <span className="text-xs font-mono text-ink-muted tabular-nums">
          {formatDayShort(selectedDateKey)}
        </span>
      </div>

      {dayStrip}

      {currentDayStatus && (
        <div
          className={`rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs font-semibold ${
            currentDayStatus === 'solved'
              ? 'bg-accent/15 text-accent'
              : 'bg-danger/15 text-danger'
          }`}
        >
          {currentDayStatus === 'solved'
            ? 'Dia concluído com acerto!'
            : 'Registrado como erro neste dia.'}
        </div>
      )}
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
      onNext={() => {
        const idx = recentDays.indexOf(selectedDateKey);
        const nextIdx = idx > 0 ? idx - 1 : recentDays.length - 1;
        setSelectedDateKey(recentDays[nextIdx]);
      }}
      onStepBack={sessionCtrl.handleStepBack}
      onStepForward={sessionCtrl.handleStepForward}
      loading={loading}
      loadError={loadError}
      onRetryLoad={() => void fetchShard()}
      nextLabel="Outro dia"
      panelHeader={panelHeader}
      mobileSubHeader={<div className="px-1 pb-1">{dayStrip}</div>}
    />
  );
}
