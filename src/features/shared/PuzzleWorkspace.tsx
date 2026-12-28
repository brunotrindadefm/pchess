import type { ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  ExternalLink,
  Eye,
  Lightbulb,
  Loader2,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { getThemeLabelPt, type PromotionPiece } from '@/core';
import { AnalysisPanel } from '@/components/analysis/AnalysisPanel';
import { PuzzleBoard } from '@/components/board/PuzzleBoard';
import { PromotionModal } from '@/components/board/PromotionModal';
import { useStockfishAnalysis } from '@/hooks/useStockfishAnalysis';
import type { BoardTheme, PuzzleSessionState } from '@/types';
import type { PendingPromotion } from '@/hooks/usePuzzleSession';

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
  statusNote?: string | null;
  ratingDelta?: number | null;
  showNextButton?: boolean;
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

function getStatusInfo(
  session: PuzzleSessionState,
  loading: boolean,
  statusNote?: string | null,
): { text: string; tone: 'neutral' | 'accent' | 'danger' | 'warn' } {
  if (loading || session.phase === 'loading' || !session.puzzle) {
    return { text: 'Carregando puzzle...', tone: 'neutral' };
  }
  if (session.phase === 'opponent_setup') {
    return { text: 'Lance do oponente...', tone: 'neutral' };
  }
  if (session.phase === 'opponent_reply') {
    return { text: 'Correto! Aguardando resposta...', tone: 'accent' };
  }
  if (session.phase === 'solved') {
    return {
      text: statusNote || (session.hadError ? 'Resolvido com apoio' : 'Excelente! Puzzle resolvido'),
      tone: 'accent',
    };
  }
  if (session.phase === 'failed') {
    return {
      text: statusNote || 'Lance incorreto. Tente novamente.',
      tone: 'danger',
    };
  }
  if (session.phase === 'analyzing') {
    return {
      text: statusNote || 'Revisando lances da solução',
      tone: 'neutral',
    };
  }
  const colorLabel = session.puzzle.playerColor === 'w' ? 'Brancas' : 'Pretas';
  return { text: `Sua vez — ${colorLabel}`, tone: 'neutral' };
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
  statusNote,
  ratingDelta = null,
  showNextButton = true,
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
  const mobileBoardWidth = stockfish.isActive
    ? 'w-[min(calc(100vw-12px),calc(100dvh-292px))]'
    : 'w-[min(calc(100vw-12px),calc(100dvh-232px))]';
  const mobileBoardMaxWidth = stockfish.isActive
    ? 'max-w-[min(calc(100vw-12px),calc(100dvh-292px))]'
    : 'max-w-[min(calc(100vw-12px),calc(100dvh-232px))]';

  const statusToneClass =
    status.tone === 'accent'
      ? 'text-accent'
      : status.tone === 'danger'
        ? 'text-danger'
        : status.tone === 'warn'
          ? 'text-warn'
          : 'text-ink';

  return (
    <div className="flex h-full w-full flex-col items-center justify-between overflow-hidden px-1.5 py-1.5 lg:flex-row lg:items-center lg:justify-center lg:gap-6 lg:px-6 lg:py-4">
      {/* Mobile compact sub-header (optional, e.g. theme name or review box badge) */}
      {mobileSubHeader && <div className="w-full shrink-0 lg:hidden">{mobileSubHeader}</div>}

      {/* Mobile Status Strip (32px) */}
      <div className={`flex h-8 w-full ${mobileBoardMaxWidth} shrink-0 items-center justify-between gap-2 px-1 lg:hidden`}>
        <div className="flex min-w-0 items-center gap-2">
          {puzzle && (
            <span
              className={`h-3 w-3 shrink-0 rounded-full border border-white/25 ${
                puzzle.playerColor === 'w' ? 'bg-[#f2f1e8]' : 'bg-[#22201d]'
              }`}
              aria-hidden="true"
            />
          )}
          <span className={`truncate text-xs font-bold ${statusToneClass}`}>{status.text}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {ratingDelta !== null && ratingDelta !== 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold font-mono tabular-nums ${
                ratingDelta > 0
                  ? 'bg-accent/20 text-accent'
                  : 'bg-danger/20 text-danger'
              }`}
            >
              {ratingDelta > 0 ? `+${ratingDelta}` : ratingDelta}
            </span>
          )}
          {puzzle && (
            <span className="rounded-full bg-elevated px-2 py-0.5 text-[11px] font-semibold font-mono text-ink-secondary tabular-nums">
              {puzzle.rating}
            </span>
          )}
        </div>
      </div>

      {/* Board Stage */}
      <div className="relative flex shrink-0 flex-col items-center justify-center">
        {loadError ? (
          <div className={`flex aspect-square ${mobileBoardWidth} flex-col items-center justify-center rounded-[var(--radius-md)] border border-danger/35 bg-surface p-5 text-center lg:w-[min(76dvh,620px)]`}>
            <p className="mb-3 text-sm font-semibold text-ink">{loadError}</p>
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
        ) : loading && !puzzle ? (
          <div className={`flex aspect-square ${mobileBoardWidth} flex-col items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-surface lg:w-[min(76dvh,620px)]`}>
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
              <AnalysisPanel
                status={stockfish.status}
                evaluation={stockfish.evaluation}
                error={stockfish.error}
                onRetry={stockfish.retry}
                variant="compact"
              />
            )}
            <div className="flex items-center justify-between gap-2 px-0.5 text-[11px]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onStepBack}
                  disabled={!canStepBack}
                  aria-label="Lance anterior"
                  className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] bg-surface text-ink-secondary hover:text-ink disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="min-w-[40px] text-center font-mono text-ink-muted tabular-nums">
                  {session.viewPly}/{Math.max(0, session.historyFens.length - 1)}
                </span>
                <button
                  type="button"
                  onClick={onStepForward}
                  disabled={!canStepForward}
                  aria-label="Próximo lance"
                  className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] bg-surface text-ink-secondary hover:text-ink disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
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
          <div className="flex items-center gap-2 rounded-[var(--radius-sm)] bg-accent/15 px-2.5 py-1 text-[11px] font-semibold text-accent">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-deep">
              <div
                className="h-full bg-accent transition-all ease-linear"
                style={{
                  width: '100%',
                  animation: `pchess-shrink ${autoAdvanceDurationMs}ms linear forwards`,
                }}
              />
            </div>
            {onCancelAutoAdvance && (
              <button
                type="button"
                onClick={onCancelAutoAdvance}
                className="flex items-center gap-1 text-ink hover:text-accent"
              >
                <X className="h-3 w-3" />
                <span>Pausar</span>
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          {!hideHintAndSolution && !isFinished && !isWrong && (
            <button
              type="button"
              onClick={onHint}
              disabled={!interactive}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-surface px-2 text-xs font-bold text-ink hover:bg-elevated disabled:opacity-40"
            >
              <Lightbulb className="h-4 w-4 text-warn" />
              <span>{session.hintLevel === 1 ? 'Mostrar lance' : 'Dica'}</span>
            </button>
          )}

          {(isWrong || isFinished) && (
            <button
              type="button"
              onClick={onRetry}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-surface px-2 text-xs font-bold text-ink hover:bg-elevated"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Tentar novamente</span>
            </button>
          )}

          {!hideHintAndSolution && !isFinished && (
            <button
              type="button"
              onClick={onRevealSolution}
              disabled={!puzzle || loading}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-surface px-2 text-xs font-bold text-ink-secondary hover:bg-elevated hover:text-ink disabled:opacity-40"
            >
              <Eye className="h-4 w-4" />
              <span>Ver solução</span>
            </button>
          )}

          {showNextButton && (isFinished || isWrong) && (
            <button
              type="button"
              onClick={onNext}
              className="flex min-h-[44px] flex-[1.2] items-center justify-center gap-1.5 rounded-[var(--radius-sm)] bg-accent px-3 text-xs font-extrabold text-[#171614] hover:opacity-95"
            >
              <span>{nextLabel}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Desktop Right Tactical Panel (>= 1024px) */}
      <aside className="hidden h-[min(76dvh,620px)] w-[340px] shrink-0 flex-col justify-between rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-surface p-4 lg:flex">
        <div className="space-y-4 overflow-y-auto pr-0.5">
          {panelHeader}

          {/* Turn / Result Banner */}
          <div
            className={`rounded-[var(--radius-md)] border px-3.5 py-3 ${
              status.tone === 'accent'
                ? 'border-accent/40 bg-accent/10'
                : status.tone === 'danger'
                  ? 'border-danger/40 bg-danger/10'
                  : 'border-[var(--border-subtle)] bg-deep'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {puzzle && (
                  <span
                    className={`h-3.5 w-3.5 shrink-0 rounded-full border border-white/25 ${
                      puzzle.playerColor === 'w' ? 'bg-[#f2f1e8]' : 'bg-[#22201d]'
                    }`}
                  />
                )}
                <span className={`text-sm font-bold ${statusToneClass}`}>{status.text}</span>
              </div>
              {ratingDelta !== null && ratingDelta !== 0 && (
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-extrabold font-mono tabular-nums ${
                    ratingDelta > 0 ? 'bg-accent/20 text-accent' : 'bg-danger/20 text-danger'
                  }`}
                >
                  {ratingDelta > 0 ? `+${ratingDelta}` : ratingDelta}
                </span>
              )}
            </div>
          </div>

          {/* Puzzle Metadata */}
          {puzzle && (
            <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-deep/70 p-3 space-y-2">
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
            <div className="flex items-center justify-between rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-2 py-1.5">
              <button
                type="button"
                onClick={onStepBack}
                disabled={!canStepBack}
                className="flex min-h-[36px] items-center gap-1 rounded-[var(--radius-sm)] px-2.5 text-xs font-semibold text-ink-secondary hover:bg-elevated hover:text-ink disabled:opacity-35"
              >
                <ChevronLeft className="h-4 w-4" />
                <span>Anterior</span>
              </button>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {session.viewPly}/{session.historyFens.length - 1}
              </span>
              <button
                type="button"
                onClick={onStepForward}
                disabled={!canStepForward}
                className="flex min-h-[36px] items-center gap-1 rounded-[var(--radius-sm)] px-2.5 text-xs font-semibold text-ink-secondary hover:bg-elevated hover:text-ink disabled:opacity-35"
              >
                <span>Próximo</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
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
                <AnalysisPanel
                  status={stockfish.status}
                  evaluation={stockfish.evaluation}
                  error={stockfish.error}
                  onRetry={stockfish.retry}
                  variant="desktop"
                />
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
                    className={`flex h-6 w-6 items-center justify-center rounded-[6px] text-white ${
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
        <div className="space-y-2.5 pt-3 border-t border-[var(--border-subtle)]">
          {autoAdvanceActive && (
            <div className="flex items-center gap-2 rounded-[var(--radius-sm)] bg-accent/15 px-3 py-1.5 text-xs font-semibold text-accent">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-deep">
                <div
                  className="h-full bg-accent"
                  style={{
                    width: '100%',
                    animation: `pchess-shrink ${autoAdvanceDurationMs}ms linear forwards`,
                  }}
                />
              </div>
              {onCancelAutoAdvance && (
                <button
                  type="button"
                  onClick={onCancelAutoAdvance}
                  className="flex items-center gap-1 text-ink hover:text-accent"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Cancelar</span>
                </button>
              )}
            </div>
          )}

          {!hideHintAndSolution && !isFinished && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onHint}
                disabled={!interactive}
                className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 text-xs font-bold text-ink hover:bg-elevated disabled:opacity-40"
              >
                <Lightbulb className="h-4 w-4 text-warn" />
                <span>{session.hintLevel === 1 ? 'Mostrar lance' : 'Dica'}</span>
              </button>
              <button
                type="button"
                onClick={onRevealSolution}
                disabled={!puzzle || loading}
                className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 text-xs font-bold text-ink-secondary hover:bg-elevated hover:text-ink disabled:opacity-40"
              >
                <Eye className="h-4 w-4" />
                <span>Ver solução</span>
              </button>
            </div>
          )}

          {(isWrong || isFinished) && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onRetry}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 text-xs font-bold text-ink hover:bg-elevated"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Tentar novamente</span>
              </button>
              {showNextButton && (
                <button
                  type="button"
                  onClick={onNext}
                  className="flex min-h-[44px] flex-[1.2] items-center justify-center gap-1.5 rounded-[var(--radius-sm)] bg-accent px-3 text-sm font-extrabold text-[#171614] hover:opacity-95"
                >
                  <span>{nextLabel}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </div>
          )}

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

      {/* Keyframe for auto-advance bar */}
      <style>{`
        @keyframes pchess-shrink {
          from { width: 100%; }
          to { width: 0%; }
        }
      `}</style>
    </div>
  );
}
