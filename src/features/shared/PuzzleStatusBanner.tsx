import type { Puzzle, PuzzleSessionState } from '@/types';

export interface StatusInfo {
  text: string;
  tone: 'neutral' | 'accent' | 'danger' | 'warn';
}

export function getStatusInfo(
  session: PuzzleSessionState,
  loading: boolean,
  statusNote?: string | null,
): StatusInfo {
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

function getStatusToneClass(tone: StatusInfo['tone']): string {
  switch (tone) {
    case 'accent':
      return 'text-accent';
    case 'danger':
      return 'text-danger';
    case 'warn':
      return 'text-warn';
    default:
      return 'text-ink';
  }
}

export interface PuzzleStatusBannerProps {
  puzzle: Puzzle | null;
  status: StatusInfo;
  ratingDelta: number | null;
  variant: 'mobile' | 'desktop';
  className?: string;
}

export function PuzzleStatusBanner({
  puzzle,
  status,
  ratingDelta,
  variant,
  className = '',
}: PuzzleStatusBannerProps) {
  const toneClass = getStatusToneClass(status.tone);
  const sideDot = puzzle && (
    <span
      className={`${variant === 'mobile' ? 'h-3 w-3' : 'h-3.5 w-3.5'} shrink-0 rounded-full border border-white/25 ${
        puzzle.playerColor === 'w' ? 'bg-[#f2f1e8]' : 'bg-[#22201d]'
      }`}
      aria-hidden="true"
    />
  );

  const deltaBadge = ratingDelta !== null && ratingDelta !== 0 && (
    <span
      className={`rounded-full px-2 py-0.5 font-mono font-extrabold tabular-nums ${
        variant === 'mobile' ? 'text-[11px]' : 'text-xs'
      } ${ratingDelta > 0 ? 'bg-accent/20 text-accent' : 'bg-danger/20 text-danger'}`}
    >
      {ratingDelta > 0 ? `+${ratingDelta}` : ratingDelta}
    </span>
  );

  if (variant === 'mobile') {
    return (
      <div className={`flex h-8 w-full shrink-0 items-center justify-between gap-2 px-1 lg:hidden ${className}`}>
        <div className="flex min-w-0 items-center gap-2">
          {sideDot}
          <span className={`truncate text-xs font-bold ${toneClass}`}>{status.text}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {deltaBadge}
          {puzzle && (
            <span className="rounded-full bg-elevated px-2 py-0.5 text-[11px] font-semibold font-mono text-ink-secondary tabular-nums">
              {puzzle.rating}
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-[var(--radius-md)] border px-3.5 py-3 ${
        status.tone === 'accent'
          ? 'border-accent/40 bg-accent/10'
          : status.tone === 'danger'
            ? 'border-danger/40 bg-danger/10'
            : 'border-[var(--border-subtle)] bg-deep'
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {sideDot}
          <span className={`text-sm font-bold ${toneClass}`}>{status.text}</span>
        </div>
        {deltaBadge}
      </div>
    </div>
  );
}
