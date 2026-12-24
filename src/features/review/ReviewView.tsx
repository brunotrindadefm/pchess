import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, RotateCcw } from 'lucide-react';
import {
  getDueMistakes,
  getUpcomingMistakes,
  hydratePuzzle,
  promoteMistakeEntry,
  recordMistakeEntry,
} from '@/core';
import { loadBucketShard, loadMistakes } from '@/storage';
import { usePuzzleSession } from '@/hooks/usePuzzleSession';
import type { ProfileController } from '@/hooks/useProfile';
import type { DatasetManifest, MistakeEntry, PlayerProfile, Puzzle } from '@/types';
import { PuzzleWorkspace } from '../shared/PuzzleWorkspace';

export interface ReviewViewProps {
  manifest: DatasetManifest;
  profile: PlayerProfile;
  profileCtrl: ProfileController;
  onNotifyActivity: (delta?: number) => void;
}

function boxLabel(entry: MistakeEntry): string {
  if (entry.mastered) {
    return 'Dominado';
  }
  return `Caixa ${entry.box + 1}/5`;
}

export function ReviewView({
  manifest,
  profile,
  profileCtrl,
  onNotifyActivity,
}: ReviewViewProps) {
  const [dueList, setDueList] = useState<MistakeEntry[]>([]);
  const [upcomingList, setUpcomingList] = useState<MistakeEntry[]>([]);
  const [activeEntry, setActiveEntry] = useState<MistakeEntry | null>(null);
  const [practiceUpcoming, setPracticeUpcoming] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [progressNote, setProgressNote] = useState<string | null>(null);

  const activeEntryRef = useRef<MistakeEntry | null>(null);
  activeEntryRef.current = activeEntry;
  const handledPuzzleRef = useRef<string | null>(null);

  const resolvePuzzle = useCallback(
    async (entry: MistakeEntry): Promise<Puzzle> => {
      if (entry.cachedRow) {
        return hydratePuzzle(entry.cachedRow, manifest.themes);
      }
      const shard = await loadBucketShard(entry.bucketKey, manifest.version);
      const row = shard.rows.find((r) => r[0] === entry.puzzleId);
      if (!row) {
        throw new Error('Puzzle não encontrado no pacote local.');
      }
      return hydratePuzzle(row, manifest.themes);
    },
    [manifest.themes, manifest.version],
  );

  const loadEntry = useCallback(
    async (entry: MistakeEntry) => {
      setLoading(true);
      setLoadError(null);
      setProgressNote(null);
      handledPuzzleRef.current = null;
      setActiveEntry(entry);
      try {
        const puzzle = await resolvePuzzle(entry);
        sessionCtrl.loadPuzzle(puzzle);
        setLoading(false);
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : 'Falha ao carregar o puzzle para revisão.',
        );
        setLoading(false);
      }
    },
    // sessionCtrl is assigned below; safe via ref/closure pattern.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolvePuzzle],
  );

  const refreshAndLoad = useCallback(
    async (allowUpcoming: boolean) => {
      setLoading(true);
      setLoadError(null);
      const all = await loadMistakes(profile.id);
      const now = Date.now();
      const due = getDueMistakes(all, now);
      const upcoming = getUpcomingMistakes(all);
      setDueList(due);
      setUpcomingList(upcoming);
      await profileCtrl.refreshDueMistakesCount();

      const nextPool = due.length > 0 ? due : allowUpcoming ? upcoming : [];
      if (nextPool.length === 0) {
        setActiveEntry(null);
        setLoading(false);
        return;
      }
      await loadEntry(nextPool[0]);
    },
    [loadEntry, profile.id, profileCtrl],
  );

  const sessionCtrl = usePuzzleSession('review', {
    onSolved: async (puzzle, info) => {
      const entry = activeEntryRef.current;
      if (!entry || !info.clean || handledPuzzleRef.current === puzzle.id) {
        return;
      }
      handledPuzzleRef.current = puzzle.id;
      const promoted = promoteMistakeEntry(entry, Date.now());
      await profileCtrl.saveMistake(promoted);
      setActiveEntry(promoted);
      setProgressNote(
        promoted.mastered
          ? 'Excelente! Puzzle dominado.'
          : `Promovido para ${boxLabel(promoted)}.`,
      );
      onNotifyActivity(1);
    },
    onFirstError: async (puzzle) => {
      const entry = activeEntryRef.current;
      if (!entry || handledPuzzleRef.current === puzzle.id) {
        return;
      }
      handledPuzzleRef.current = puzzle.id;
      const demoted = recordMistakeEntry(entry, puzzle, Date.now(), true, entry.cachedRow);
      await profileCtrl.saveMistake(demoted);
      setActiveEntry(demoted);
      setProgressNote('Voltou para a Caixa 1/5 para reforço.');
      onNotifyActivity(1);
    },
  });

  useEffect(() => {
    void refreshAndLoad(false);
    // Load review queue once when view mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  if (!loading && !activeEntry) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center overflow-y-auto px-4 py-6 text-center">
        <div className="w-full max-w-md space-y-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-surface p-6">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/15 text-accent">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h1 className="text-xl font-extrabold text-ink">Tudo em dia!</h1>
          <p className="text-sm text-ink-secondary">
            {upcomingList.length > 0
              ? `Você não tem erros pendentes agora. Há ${upcomingList.length} ${
                  upcomingList.length === 1 ? 'puzzle agendado' : 'puzzles agendados'
                } para futuras revisões.`
              : 'Nenhum erro registrado ainda. Quando você errar um puzzle no Ranqueado, ele aparecerá aqui para repetição espaçada.'}
          </p>
          {upcomingList.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPracticeUpcoming(true);
                void refreshAndLoad(true);
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-accent px-4 text-sm font-extrabold text-[#171614]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Praticar próximos ({upcomingList.length})</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const panelHeader = (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <RotateCcw className="h-5 w-5 text-accent" />
          <h1 className="text-base font-extrabold text-ink">Revisar erros</h1>
        </div>
        <span className="rounded-full bg-elevated px-2 py-0.5 text-[11px] font-semibold text-ink-secondary tabular-nums">
          {dueList.length} pendentes
        </span>
      </div>

      {activeEntry && (
        <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-ink">{boxLabel(activeEntry)}</span>
            <span className="text-ink-muted tabular-nums">
              Erros: {activeEntry.failCount}
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {[0, 1, 2, 3, 4].map((boxIdx) => {
              const filled = activeEntry.mastered || boxIdx <= activeEntry.box;
              return (
                <span
                  key={boxIdx}
                  className={`h-2 rounded-full ${filled ? 'bg-accent' : 'bg-elevated'}`}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  const mobileSubHeader = activeEntry ? (
    <div className="flex items-center justify-between px-1 pb-0.5 text-[11px]">
      <span className="font-bold text-accent">{boxLabel(activeEntry)}</span>
      <span className="text-ink-muted tabular-nums">
        {dueList.length > 0
          ? `${dueList.length} pendentes`
          : `Agendado (${upcomingList.length})`}
      </span>
    </div>
  ) : undefined;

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
      onNext={() => void refreshAndLoad(practiceUpcoming)}
      onStepBack={sessionCtrl.handleStepBack}
      onStepForward={sessionCtrl.handleStepForward}
      loading={loading}
      loadError={loadError}
      onRetryLoad={() => void refreshAndLoad(practiceUpcoming)}
      statusNote={progressNote}
      nextLabel="Próximo erro"
      panelHeader={panelHeader}
      mobileSubHeader={mobileSubHeader}
    />
  );
}
