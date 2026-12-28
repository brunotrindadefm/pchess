import { formatEvalLabel, scoreToWhitePercent } from '@/engine';

export interface EvalBarProps {
  scoreCp: number | null;
  mateIn: number | null;
  /** False while waiting for the first UCI score line. */
  hasEval?: boolean;
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}

/**
 * Evaluation bar showing White vs Black advantage using the canonical pchess palette.
 * Neutral 50/50 bar is shown while loading before the first search line arrives.
 */
export function EvalBar({
  scoreCp,
  mateIn,
  hasEval = true,
  orientation = 'horizontal',
  className = '',
}: EvalBarProps) {
  const whitePercent = hasEval ? scoreToWhitePercent({ scoreCp, mateIn }) : 50;
  const label = hasEval ? formatEvalLabel({ scoreCp, mateIn }) : '...';
  const ariaValue = Math.round(whitePercent);
  const ariaLabel = hasEval
    ? `Avaliação do Stockfish: ${label}`
    : 'Avaliação do Stockfish: calculando';

  if (orientation === 'vertical') {
    const whiteWinning = whitePercent >= 50;
    return (
      <div
        role="meter"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={ariaValue}
        className={`relative w-6 overflow-hidden rounded-[6px] border border-[var(--border-subtle)] bg-[#171614] select-none ${className}`}
      >
        <div
          className="absolute inset-x-0 bottom-0 bg-[#ebecd0] transition-[height] duration-300 ease-out"
          style={{ height: `${whitePercent}%` }}
        />
        <span
          className={`absolute inset-x-0 text-center font-mono text-[9px] font-bold leading-none tabular-nums ${
            whiteWinning
              ? 'bottom-1 text-[#171614]'
              : 'top-1 text-[#ebecd0]'
          }`}
        >
          {label}
        </span>
      </div>
    );
  }

  return (
    <div
      role="meter"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={ariaValue}
      className={`relative h-4 w-full overflow-hidden rounded-[6px] border border-[var(--border-subtle)] bg-[#171614] select-none ${className}`}
    >
      <div
        className="absolute inset-y-0 left-0 bg-[#ebecd0] transition-[width] duration-300 ease-out"
        style={{ width: `${whitePercent}%` }}
      />
      <div className="absolute inset-0 flex items-center justify-between px-1.5 font-mono text-[10px] font-bold leading-none tabular-nums">
        <span className={whitePercent >= 24 ? 'text-[#171614]' : 'text-[#ebecd0]'}>
          {whitePercent >= 50 ? label : ''}
        </span>
        <span className={whitePercent > 76 ? 'text-[#171614]' : 'text-[#ebecd0]'}>
          {whitePercent < 50 ? label : ''}
        </span>
      </div>
    </div>
  );
}
