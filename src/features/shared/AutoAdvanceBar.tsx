import { X } from 'lucide-react';

export interface AutoAdvanceBarProps {
  durationMs: number;
  onCancel?: () => void;
  variant: 'mobile' | 'desktop';
}

export function AutoAdvanceBar({ durationMs, onCancel, variant }: AutoAdvanceBarProps) {
  const isMobile = variant === 'mobile';
  return (
    <div
      className={`flex items-center gap-2 rounded-[var(--radius-sm)] bg-accent/15 font-semibold text-accent ${
        isMobile ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
      }`}
    >
      <div
        className={`flex-1 overflow-hidden rounded-full bg-deep ${isMobile ? 'h-1' : 'h-1.5'}`}
      >
        <div
          className="h-full bg-accent"
          style={{
            width: '100%',
            animation: `pchess-shrink ${durationMs}ms linear forwards`,
          }}
        />
      </div>
      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="flex items-center gap-1 text-ink hover:text-accent"
        >
          <X className={isMobile ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
          <span>{isMobile ? 'Pausar' : 'Cancelar'}</span>
        </button>
      )}
    </div>
  );
}
