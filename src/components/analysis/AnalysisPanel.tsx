import { useMemo } from 'react';
import { Cpu, Loader2, RotateCcw } from 'lucide-react';
import { formatEvalLabel, uciPvToSan } from '@/engine';
import type { EngineEval, EngineLine, StockfishState } from '@/types';
import { EvalBar } from './EvalBar';

export interface AnalysisPanelProps {
  status: StockfishState['status'];
  evaluation: EngineEval | null;
  error: string | null;
  onRetry?: () => void;
  variant?: 'desktop' | 'compact';
}

function getBadgeClasses(line: EngineLine | undefined): string {
  if (!line) {
    return 'bg-elevated text-ink-secondary';
  }
  if (line.mateIn !== null) {
    return line.mateIn > 0
      ? 'bg-accent/20 text-accent'
      : 'bg-danger/20 text-danger';
  }
  const cp = line.scoreCp ?? 0;
  if (cp >= 80) {
    return 'bg-accent/20 text-accent';
  }
  if (cp <= -80) {
    return 'bg-danger/20 text-danger';
  }
  return 'bg-elevated text-[#ebecd0]';
}

function getStatusText(
  status: StockfishState['status'],
  evaluation: EngineEval | null,
): string {
  if (status === 'loading') {
    return 'Carregando...';
  }
  if (evaluation && evaluation.depth > 0) {
    return status === 'analyzing'
      ? `Prof. ${evaluation.depth}...`
      : `Prof. ${evaluation.depth}`;
  }
  if (status === 'analyzing') {
    return 'Analisando...';
  }
  return 'Pronto';
}

export function AnalysisPanel({
  status,
  evaluation,
  error,
  onRetry,
  variant = 'desktop',
}: AnalysisPanelProps) {
  const topLine = evaluation?.lines[0];
  const hasEval = Boolean(topLine);
  const topLabel = topLine
    ? formatEvalLabel({ scoreCp: topLine.scoreCp, mateIn: topLine.mateIn })
    : '—';
  const statusText = getStatusText(status, evaluation);
  const isBusy = status === 'loading' || status === 'analyzing';

  const formattedLines = useMemo(() => {
    if (!evaluation) {
      return [];
    }
    const maxPlies = variant === 'compact' ? 4 : 6;
    const sliceCount = variant === 'compact' ? 1 : 2;
    return evaluation.lines.slice(0, sliceCount).map((line) => ({
      line,
      label: formatEvalLabel({ scoreCp: line.scoreCp, mateIn: line.mateIn }),
      san: uciPvToSan(evaluation.fen, line.pv, maxPlies),
    }));
  }, [evaluation, variant]);

  if (variant === 'compact') {
    if (status === 'error') {
      return (
        <div className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-danger/35 bg-danger/10 px-2.5 py-1.5 text-[11px] text-danger">
          <span className="truncate">{error || 'Erro ao carregar o Stockfish.'}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="shrink-0 rounded px-1.5 py-0.5 font-bold text-ink hover:bg-elevated"
            >
              Tentar
            </button>
          )}
        </div>
      );
    }

    const bestSan = formattedLines[0]?.san ?? '';

    return (
      <div className="space-y-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-2 py-1.5">
        <EvalBar
          scoreCp={topLine?.scoreCp ?? null}
          mateIn={topLine?.mateIn ?? null}
          hasEval={hasEval}
          className="h-3.5"
        />
        <div className="flex items-center gap-2 text-[11px]">
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${getBadgeClasses(topLine)}`}
          >
            {topLabel}
          </span>
          <span className="min-w-0 flex-1 truncate font-mono text-ink-secondary">
            {bestSan ||
              (status === 'ready' && !hasEval
                ? 'Posição final (mate ou empate)'
                : status === 'loading'
                  ? 'Carregando Stockfish...'
                  : 'Calculando melhor lance...')}
          </span>
          <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-ink-muted tabular-nums">
            {isBusy && <Loader2 className="h-3 w-3 animate-spin text-accent" />}
            {statusText}
          </span>
        </div>
      </div>
    );
  }

  // Desktop panel view
  if (status === 'error') {
    return (
      <div className="rounded-[var(--radius-md)] border border-danger/35 bg-danger/10 p-3 space-y-2">
        <p className="text-xs font-medium text-danger">
          {error || 'Não foi possível carregar o Stockfish.'}
        </p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 text-xs font-bold text-ink hover:bg-elevated"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Tentar novamente</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-deep p-3 space-y-2.5">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Cpu className="h-3.5 w-3.5 text-accent" />
          <span className="text-xs font-bold text-ink">Stockfish 19</span>
        </div>
        <div className="flex items-center gap-1.5">
          {isBusy && <Loader2 className="h-3 w-3 animate-spin text-accent" />}
          <span className="font-mono text-[11px] font-medium text-ink-muted tabular-nums">
            {statusText}
          </span>
        </div>
      </div>

      {/* Horizontal evaluation bar */}
      <EvalBar
        scoreCp={topLine?.scoreCp ?? null}
        mateIn={topLine?.mateIn ?? null}
        hasEval={hasEval}
      />

      {/* Principal variations (MultiPV 1 & 2) */}
      <div className="space-y-1.5">
        {formattedLines.length > 0 ? (
          formattedLines.map(({ line, label, san }) => (
            <div
              key={line.multipv}
              className="flex items-start gap-2 rounded-[var(--radius-sm)] bg-surface/80 px-2 py-1.5"
            >
              <span
                className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums ${getBadgeClasses(line)}`}
              >
                {label}
              </span>
              <span className="min-w-0 flex-1 break-words font-mono text-[11px] leading-snug text-ink-secondary">
                {san || '—'}
              </span>
            </div>
          ))
        ) : (
          <div className="rounded-[var(--radius-sm)] bg-surface/60 px-2.5 py-2 text-center text-[11px] text-ink-muted">
            {status === 'ready'
              ? 'Posição final (mate ou empate)'
              : status === 'loading'
                ? 'Carregando engine WASM...'
                : 'Calculando variantes...'}
          </div>
        )}
      </div>
    </div>
  );
}
