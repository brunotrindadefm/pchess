import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface MoveNavControlsProps {
  viewPly: number;
  totalPlies: number;
  canStepBack: boolean;
  canStepForward: boolean;
  onStepBack: () => void;
  onStepForward: () => void;
  variant: 'mobile' | 'desktop';
}

export function MoveNavControls({
  viewPly,
  totalPlies,
  canStepBack,
  canStepForward,
  onStepBack,
  onStepForward,
  variant,
}: MoveNavControlsProps) {
  const safeTotal = Math.max(0, totalPlies);

  if (variant === 'mobile') {
    return (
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
          {viewPly}/{safeTotal}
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
    );
  }

  return (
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
        {viewPly}/{safeTotal}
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
  );
}
