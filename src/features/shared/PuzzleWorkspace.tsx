import { lazy, Suspense, useEffect, type CSSProperties, type ReactNode } from 'react';
import { Check, Cpu, ExternalLink, Loader2, Square, X } from 'lucide-react';
import { getThemeLabelPt, type PromotionPiece } from '@/core';
import { PuzzleBoard } from '@/components/board/PuzzleBoard';
import { PromotionModal } from '@/components/board/PromotionModal';
import { useStockfishAnalysis } from '@/hooks/useStockfishAnalysis';
import type { BoardTheme, PuzzleSessionState } from '@/types';
import type { PendingPromotion } from '@/hooks/usePuzzleSession';
import { AutoAdvanceBar } from './AutoAdvanceBar';
import { MoveNavControls } from './MoveNavControls';
import { PuzzleActionBar } from './PuzzleActionBar';
import { getStatusInfo, PuzzleStatusBanner } from './PuzzleStatusBanner';

const AnalysisPanel = lazy(() =>
  import('@/components/analysis/AnalysisPanel').then((m) => ({ default: m.AnalysisPanel })),
);

export interface SessionHistoryDot {
  id: string;
  solved: boolean;
  rating: number;
}

export interface PuzzleWorkspaceProps {
  session: PuzzleSessionState;
  boardTheme: BoardTheme;
  showCoordinates: boolean;
  hintSquare: string | null;
  hintArrow: { from: string; to: string } | null;
  pendingPromotion: PendingPromotion | null;
  onMoveAttempt: (from: string, to: string) => boolean;
  onSubmitPromotion: (piece: PromotionPiece) => void;
  onCancelPromotion: () => void;
  onHint: () => void;
  onRetry: () => void;
  onRevealSolution: () => void;
  onNext: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  loading?: boolean;
  loadError?: string | null;
  onRetryLoad?: () => void;
  loadErrorAction?: { label: string; onClick: () => void };
  statusNote?: string | null;
  ratingDelta?: number | null;
  showNextButton?: boolean;
  allowRetry?: boolean;
  nextLabel?: string;
  autoAdvanceActive?: boolean;
  autoAdvanceDurationMs?: number;
  onCancelAutoAdvance?: () => void;
  autoAdvanceToggle?: {
    enabled: boolean;
    onToggle: () => void;
  };
  recentResults?: SessionHistoryDot[];
  panelHeader?: ReactNode;
  mobileSubHeader?: ReactNode;
  hideHintAndSolution?: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function PuzzleWorkspace({
  session,
  boardTheme,
  showCoordinates,
  hintSquare,
  hintArrow,
  pendingPromotion,
  onMoveAttempt,
  onSubmitPromotion,
  onCancelPromotion,
  onHint,
  onRetry,
  onRevealSolution,
  onNext,
  onStepBack,
  onStepForward,
  loading = false,
  loadError = null,
  onRetryLoad,
  loadErrorAction,
  statusNote,
  ratingDelta = null,
  showNextButton = true,
  allowRetry = true,
  nextLabel = 'Próximo',
  autoAdvanceActive = false,
  autoAdvanceDurationMs = 900,
  onCancelAutoAdvance,
  autoAdvanceToggle,
  recentResults,
  panelHeader,
  mobileSubHeader,
  hideHintAndSolution = false,
}: PuzzleWorkspaceProps) {
  const puzzle = session.puzzle;
  const orientation: 'white' | 'black' = puzzle?.playerColor === 'b' ? 'black' : 'white';
  const interactive = !loading && session.phase === 'player_turn';
  const isFinished = session.phase === 'solved' || session.phase === 'analyzing';
  const isWrong = session.phase === 'failed';
  const status = getStatusInfo(session, loading, statusNote);
  const totalPlies = Math.max(0, session.historyFens.length - 1);
  const canStepBack = session.historyFens.length > 1 && session.viewPly > 0;
  const canStepForward =
    session.historyFens.length > 1 && session.viewPly < session.historyFens.length - 1;
  const displayFen = session.fen || '8/8/8/8/8/8/8/8 w - - 0 1';
  const canAnalyze = isFinished && Boolean(puzzle) && !hideHintAndSolution;
  const stockfish = useStockfishAnalysis({
    fen: displayFen,
    enabled: canAnalyze,
    puzzleId: puzzle?.id ?? null,
  });

  // Dynamic vertical chrome reservation keeps bottom controls unclipped on short 375x667 viewports.
  const mobileChromeOffsetPx =
    232 +
    (isFinished ? 16 : 0) +
    (mobileSubHeader ? 48 : 0) +
    (stockfish.isActive && canAnalyze ? 64 : 0);

  const workspaceStyle = {
    '--board-offset': `${mobileChromeOffsetPx}px`,
  } as CSSProperties;

  const mobileBoardWidth = 'w-[min(calc(100vw-12px),calc(100dvh-var(--board-offset)))]';
  const mobileBoardMaxWidth = 'max-w-[min(calc(100vw-12px),calc(100dvh-var(--board-offset)))]';

  // Desktop keyboard shortcuts: Left/Right step solution plies, Enter advances after completion.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (pendingPromotion || isEditableTarget(event.target)) {
        return;
      }
      if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]')) {
        return;
      }

      if (event.key === 'ArrowLeft' && isFinished && canStepBack) {
        event.preventDefault();
        onStepBack();
      } else if (event.key === 'ArrowRight' && isFinished && canStepForward) {
        event.preventDefault();
        onStepForward();
      } else if (
        event.key === 'Enter' &&
        showNextButton &&
        (isFinished || isWrong) &&
        !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement)
      ) {
        event.preventDefault();
        onNext();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    canStepBack,
    canStepForward,
    isFinished,
    isWrong,
    onNext,
    onStepBack,
    onStepForward,
    pendingPromotion,
    showNextButton,
  ]);

  const analysisFallback = (
    <div className="flex items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 py-2 text-[11px] text-ink-muted">
      <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
      <span>Carregando painel de análise...</span>
    </div>
  );

  return (
    <div
      style={workspaceStyle}
      className="flex h-full w-full flex-col items-center justify-between overflow-hidden px-1.5 py-1.5 lg:flex-row lg:items-center lg:justify-center lg:gap-6 lg:px-6 lg:py-4"
    >
      {/* Mobile compact sub-header (optional, e.g. theme name or review box badge) */}
      {mobileSubHeader && <div className="w-full shrink-0 lg:hidden">{mobileSubHeader}</div>}

      {/* Mobile Status Strip (32px) */}
      <PuzzleStatusBanner
        puzzle={puzzle}
        status={status}
        ratingDelta={ratingDelta}
        variant="mobile"
        className={mobileBoardMaxWidth}
      />

      {/* Board Stage */}
      <div className="relative flex shrink-0 flex-col items-center justify-center">
        {loadError ? (
          <div
            className={`flex aspect-square ${mobileBoardWidth} flex-col items-center justify-center gap-3 rounded-[var(--radius-md)] border border-danger/35 bg-surface p-5 text-center lg:w-[min(76dvh,620px)]`}
          >
            <p className="text-sm font-semibold text-ink">{loadError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {loadErrorAction && (
                <button
                  type="button"
                  onClick={loadErrorAction.onClick}
                  className="min-h-[42px] rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-deep px-4 text-sm font-bold text-ink hover:bg-elevated"
                >
                  {loadErrorAction.label}
                </button>
              )}
              {onRetryLoad && (
                <button
                  type="button"
                  onClick={onRetryLoad}
                  className="min-h-[42px] rounded-[var(--radius-sm)] bg-accent px-4 text-sm font-bold text-[#171614]"
                >
                  Tentar novamente
                </button>
              )}
            </div>
          </div>
        ) : loading && !puzzle ? (
          <div
            className={`flex aspect-square ${mobileBoardWidth} flex-col items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-surface lg:w-[min(76dvh,620px)]`}
          >
            <Loader2 className="h-7 w-7 animate-spin text-accent" />
            <span className="text-xs font-medium text-ink-secondary">Carregando puzzle...</span>
          </div>
        ) : (
          <PuzzleBoard
            fen={displayFen}
            orientation={orientation}
            boardTheme={boardTheme}
            showCoordinates={showCoordinates}
            interactive={interactive}
            lastMove={session.lastMove}
            wrongMove={session.wrongMove}
            hintSquare={hintSquare}
            hintArrow={hintArrow}
            engineArrow={stockfish.engineArrow}
            onMoveAttempt={onMoveAttempt}
            sizeClassName={`${mobileBoardWidth} lg:w-[min(76dvh,620px)]`}
          />
        )}
      </div>

      {/* Mobile Action Bar below board */}
      <div className={`w-full ${mobileBoardMaxWidth} shrink-0 space-y-1.5 pt-1 lg:hidden`}>
        {isFinished && puzzle && (
          <div className="space-y-1.5">
            {stockfish.isActive && canAnalyze && (
              <Suspense fallback={analysisFallback}>
                <AnalysisPanel
                  status={stockfish.status}
                  evaluation={stockfish.evaluation}
                  error={stockfish.error}
                  onRetry={stockfish.retry}
                  variant="compact"
                />
              </Suspense>
            )}
            <div className="flex items-center justify-between gap-2 px-0.5 text-[11px]">
              <MoveNavControls
                viewPly={session.viewPly}
                totalPlies={totalPlies}
                canStepBack={canStepBack}
                canStepForward={canStepForward}
                onStepBack={onStepBack}
                onStepForward={onStepForward}
                variant="mobile"
              />
              <div className="flex items-center gap-2">
                {canAnalyze && (
                  <button
                    type="button"
                    onClick={stockfish.toggle}
                    aria-pressed={stockfish.isActive}
                    className={`inline-flex h-8 items-center gap-1 rounded-[var(--radius-sm)] border px-2 font-semibold transition-colors ${
                      stockfish.isActive
                        ? 'border-accent/45 bg-accent/15 text-accent'
                        : 'border-[var(--border-subtle)] bg-surface text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {stockfish.isActive ? (
                      <>
                        <Square className="h-3 w-3 fill-current" />
                        <span>Parar</span>
                      </>
                    ) : (
                      <>
                        <Cpu className="h-3.5 w-3.5" />
                        <span>Stockfish</span>
                      </>
                    )}
                  </button>
                )}
                <a
                  href={puzzle.gameUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Ver partida no Lichess"
                  className="inline-flex h-8 items-center gap-1 font-medium text-ink-secondary hover:text-accent"
                >
                  <span>{canAnalyze ? 'Lichess' : 'Ver partida no Lichess'}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </div>
        )}

        {autoAdvanceActive && (
          <AutoAdvanceBar
            durationMs={autoAdvanceDurationMs}
            onCancel={onCancelAutoAdvance}
            variant="mobile"
          />
        )}

        <PuzzleActionBar
          variant="mobile"
          hasPuzzle={Boolean(puzzle)}
          loading={loading}
          interactive={interactive}
          isFinished={isFinished}
          isWrong={isWrong}
          hintLevel={session.hintLevel}
          hideHintAndSolution={hideHintAndSolution}
          allowRetry={allowRetry}
          showNextButton={showNextButton}
          nextLabel={nextLabel}
          onHint={onHint}
          onRevealSolution={onRevealSolution}
          onRetry={onRetry}
          onNext={onNext}
        />
      </div>

      {/* Desktop Right Tactical Panel (>= 1024px) */}
      <aside className="hidden h-[min(76dvh,620px)] w-[340px] shrink-0 flex-col justify-between rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-surface p-4 lg:flex">
        <div className="space-y-4 overflow-y-auto pr-0.5">
          {panelHeader}

          <PuzzleStatusBanner
            puzzle={puzzle}
            status={status}
            ratingDelta={ratingDelta}
            variant="desktop"
          />

          {/* Puzzle Metadata */}
          {puzzle && (
            <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-deep/70 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-ink-muted">Rating do puzzle</span>
                <span className="font-mono font-bold text-ink tabular-nums">{puzzle.rating}</span>
              </div>
              {isFinished && puzzle.themes.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {puzzle.themes.slice(0, 5).map((slug) => (
                    <span
                      key={slug}
                      className="rounded-full bg-elevated px-2 py-0.5 text-[11px] font-medium text-ink-secondary"
                    >
                      {getThemeLabelPt(slug)}
                    </span>
                  ))}
                </div>
              )}
              {isFinished && (
                <a
                  href={puzzle.gameUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-ink-secondary hover:text-accent"
                >
                  <span>Ver partida no Lichess</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          )}

          {/* Post-Puzzle Move Navigation */}
          {isFinished && session.historyFens.length > 1 && (
            <MoveNavControls
              viewPly={session.viewPly}
              totalPlies={totalPlies}
              canStepBack={canStepBack}
              canStepForward={canStepForward}
              onStepBack={onStepBack}
              onStepForward={onStepForward}
              variant="desktop"
            />
          )}

          {/* Post-Puzzle Stockfish 19 Analysis */}
          {canAnalyze && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={stockfish.toggle}
                aria-pressed={stockfish.isActive}
                className={`flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[var(--radius-sm)] border px-3 text-xs font-bold transition-colors ${
                  stockfish.isActive
                    ? 'border-accent/45 bg-accent/15 text-accent hover:bg-accent/20'
                    : 'border-[var(--border-subtle)] bg-deep text-ink hover:bg-elevated'
                }`}
              >
                {stockfish.isActive ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Parar análise</span>
                  </>
                ) : (
                  <>
                    <Cpu className="h-4 w-4 text-accent" />
                    <span>Analisar com Stockfish</span>
                  </>
                )}
              </button>

              {stockfish.isActive && (
                <Suspense fallback={analysisFallback}>
                  <AnalysisPanel
                    status={stockfish.status}
                    evaluation={stockfish.evaluation}
                    error={stockfish.error}
                    onRetry={stockfish.retry}
                    variant="desktop"
                  />
                </Suspense>
              )}
            </div>
          )}

          {/* Recent Session Icons */}
          {recentResults && recentResults.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-semibold text-ink-muted">Sessão recente</div>
              <div className="flex flex-wrap gap-1.5">
                {recentResults.slice(-12).map((item, idx) => (
                  <span
                    key={`${item.id}-${idx}`}
                    title={`Puzzle ${item.rating}`}
                    className={`flex h-6 w-6 items-center justify-center rounded-[6px] ${
                      item.solved ? 'bg-accent/25 text-accent' : 'bg-danger/25 text-danger'
                    }`}
                  >
                    {item.solved ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Panel Controls */}
        <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
          {autoAdvanceActive && (
            <AutoAdvanceBar
              durationMs={autoAdvanceDurationMs}
              onCancel={onCancelAutoAdvance}
              variant="desktop"
            />
          )}

          <PuzzleActionBar
            variant="desktop"
            hasPuzzle={Boolean(puzzle)}
            loading={loading}
            interactive={interactive}
            isFinished={isFinished}
            isWrong={isWrong}
            hintLevel={session.hintLevel}
            hideHintAndSolution={hideHintAndSolution}
            allowRetry={allowRetry}
            showNextButton={showNextButton}
            nextLabel={nextLabel}
            onHint={onHint}
            onRevealSolution={onRevealSolution}
            onRetry={onRetry}
            onNext={onNext}
          />

          {autoAdvanceToggle && (
            <button
              type="button"
              role="switch"
              aria-checked={autoAdvanceToggle.enabled}
              onClick={autoAdvanceToggle.onToggle}
              className="flex w-full items-center justify-between rounded-[var(--radius-sm)] px-1 py-1 text-xs text-ink-secondary hover:text-ink"
            >
              <span>Auto-avanço</span>
              <span
                className={`relative h-5 w-9 rounded-full transition-colors ${
                  autoAdvanceToggle.enabled ? 'bg-accent' : 'bg-elevated'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                    autoAdvanceToggle.enabled ? 'translate-x-[18px]' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </button>
          )}
        </div>
      </aside>

      {/* Promotion Modal */}
      {pendingPromotion && (
        <PromotionModal
          color={pendingPromotion.color}
          onSelect={onSubmitPromotion}
          onCancel={onCancelPromotion}
        />
      )}
    </div>
  );
}
