import { ArrowRight, Eye, Lightbulb, RotateCcw } from 'lucide-react';

export interface PuzzleActionBarProps {
  variant: 'mobile' | 'desktop';
  hasPuzzle: boolean;
  loading: boolean;
  interactive: boolean;
  isFinished: boolean;
  isWrong: boolean;
  hintLevel: 0 | 1 | 2;
  hideHintAndSolution: boolean;
  allowRetry: boolean;
  showNextButton: boolean;
  nextLabel: string;
  onHint: () => void;
  onRevealSolution: () => void;
  onRetry: () => void;
  onNext: () => void;
}

export function PuzzleActionBar({
  variant,
  hasPuzzle,
  loading,
  interactive,
  isFinished,
  isWrong,
  hintLevel,
  hideHintAndSolution,
  allowRetry,
  showNextButton,
  nextLabel,
  onHint,
  onRevealSolution,
  onRetry,
  onNext,
}: PuzzleActionBarProps) {
  const hintLabel = hintLevel === 1 ? 'Mostrar lance' : 'Dica';
  const showRetry = allowRetry && (isWrong || isFinished);
  const showNext = showNextButton && (isFinished || isWrong);

  if (variant === 'mobile') {
    return (
      <div className="flex items-center gap-2">
        {!hideHintAndSolution && !isFinished && !isWrong && (
          <button
            type="button"
            onClick={onHint}
            disabled={!interactive}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-surface px-2 text-xs font-bold text-ink hover:bg-elevated disabled:opacity-40"
          >
            <Lightbulb className="h-4 w-4 text-warn" />
            <span>{hintLabel}</span>
          </button>
        )}

        {showRetry && (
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
            disabled={!hasPuzzle || loading}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-surface px-2 text-xs font-bold text-ink-secondary hover:bg-elevated hover:text-ink disabled:opacity-40"
          >
            <Eye className="h-4 w-4" />
            <span>Ver solução</span>
          </button>
        )}

        {showNext && (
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
    );
  }

  return (
    <>
      {!hideHintAndSolution && !isFinished && (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onHint}
            disabled={!interactive}
            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 text-xs font-bold text-ink hover:bg-elevated disabled:opacity-40"
          >
            <Lightbulb className="h-4 w-4 text-warn" />
            <span>{hintLabel}</span>
          </button>
          <button
            type="button"
            onClick={onRevealSolution}
            disabled={!hasPuzzle || loading}
            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 text-xs font-bold text-ink-secondary hover:bg-elevated hover:text-ink disabled:opacity-40"
          >
            <Eye className="h-4 w-4" />
            <span>Ver solução</span>
          </button>
        </div>
      )}

      {(showRetry || showNext) && (
        <div className="flex gap-2">
          {showRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 text-xs font-bold text-ink hover:bg-elevated"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Tentar novamente</span>
            </button>
          )}
          {showNext && (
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
    </>
  );
}
