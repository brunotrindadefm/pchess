import type { PromotionPiece } from '@/core';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { X } from 'lucide-react';

export interface PromotionModalProps {
  color: 'w' | 'b';
  onSelect: (piece: PromotionPiece) => void;
  onCancel: () => void;
}

const PROMO_OPTIONS: Array<{
  piece: PromotionPiece;
  label: string;
  shortLabel: string;
  glyphW: string;
  glyphB: string;
}> = [
  { piece: 'q', label: 'Dama', shortLabel: 'D', glyphW: '♕', glyphB: '♛' },
  { piece: 'r', label: 'Torre', shortLabel: 'T', glyphW: '♖', glyphB: '♜' },
  { piece: 'b', label: 'Bispo', shortLabel: 'B', glyphW: '♗', glyphB: '♝' },
  { piece: 'n', label: 'Cavalo', shortLabel: 'C', glyphW: '♘', glyphB: '♞' },
];

export function PromotionModal({ color, onSelect, onCancel }: PromotionModalProps) {
  const dialogRef = useDialogA11y(onCancel);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Escolher peça para promoção"
      onClick={onCancel}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-xs rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-surface p-4 shadow-2xl focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold text-ink">Promover peão para</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancelar promoção"
            className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] text-ink-secondary hover:bg-elevated hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {PROMO_OPTIONS.map((opt) => (
            <button
              key={opt.piece}
              type="button"
              onClick={() => onSelect(opt.piece)}
              className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-elevated px-3 py-2 text-ink transition-colors hover:border-accent hover:bg-accent/15 active:scale-[0.98]"
            >
              <span className="text-3xl leading-none" aria-hidden="true">
                {color === 'w' ? opt.glyphW : opt.glyphB}
              </span>
              <span className="text-xs font-semibold text-ink-secondary">
                {opt.label} ({opt.shortLabel})
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
