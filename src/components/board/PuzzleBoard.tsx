import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Chess, type Square } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import { getLegalTargets } from '@/core';
import type { BoardTheme } from '@/types';

const BOARD_PALETTES: Record<
  BoardTheme,
  { light: string; dark: string; hlLight: string; hlDark: string }
> = {
  clube: {
    light: '#ebecd0',
    dark: '#739552',
    hlLight: '#f5f682',
    hlDark: '#baca44',
  },
  nogueira: {
    light: '#ecd8b8',
    dark: '#a97a54',
    hlLight: '#f3d26b',
    hlDark: '#c9993a',
  },
  ardosia: {
    light: '#dee3e6',
    dark: '#7e96a3',
    hlLight: '#b9d98b',
    hlDark: '#7ea862',
  },
};

function isLightSquare(sq: string): boolean {
  const file = sq.charCodeAt(0) - 97;
  const rank = Number.parseInt(sq[1], 10) - 1;
  return (file + rank) % 2 === 1;
}

function getOwnPieceAt(fen: string, square: string, color: 'w' | 'b'): boolean {
  if (!fen || fen === 'start') {
    return false;
  }
  try {
    const chess = new Chess(fen);
    const piece = chess.get(square as Square);
    return Boolean(piece && piece.color === color);
  } catch {
    return false;
  }
}

function hasAnyPieceAt(fen: string, square: string): boolean {
  if (!fen || fen === 'start') {
    return false;
  }
  try {
    const chess = new Chess(fen);
    return Boolean(chess.get(square as Square));
  } catch {
    return false;
  }
}

export interface PuzzleBoardProps {
  fen: string;
  orientation: 'white' | 'black';
  boardTheme: BoardTheme;
  showCoordinates: boolean;
  interactive: boolean;
  lastMove: { from: string; to: string } | null;
  wrongMove: { from: string; to: string } | null;
  hintSquare: string | null;
  hintArrow: { from: string; to: string } | null;
  engineArrow?: { from: string; to: string } | null;
  onMoveAttempt: (from: string, to: string) => boolean;
  sizeClassName?: string;
}

export function PuzzleBoard({
  fen,
  orientation,
  boardTheme,
  showCoordinates,
  interactive,
  lastMove,
  wrongMove,
  hintSquare,
  hintArrow,
  engineArrow = null,
  onMoveAttempt,
  sizeClassName = '',
}: PuzzleBoardProps) {
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [legalTargets, setLegalTargets] = useState<string[]>([]);

  const playerColor: 'w' | 'b' = orientation === 'white' ? 'w' : 'b';
  const palette = BOARD_PALETTES[boardTheme] ?? BOARD_PALETTES.clube;

  // Reset selection whenever position or interactivity changes.
  useEffect(() => {
    setSelectedSquare(null);
    setLegalTargets([]);
  }, [fen, interactive]);

  const squareStyles = useMemo<Record<string, CSSProperties>>(() => {
    const styles: Record<string, CSSProperties> = {};

    if (lastMove) {
      styles[lastMove.from] = {
        backgroundColor: isLightSquare(lastMove.from) ? palette.hlLight : palette.hlDark,
      };
      styles[lastMove.to] = {
        backgroundColor: isLightSquare(lastMove.to) ? palette.hlLight : palette.hlDark,
      };
    }

    if (selectedSquare) {
      styles[selectedSquare] = {
        backgroundColor: 'rgba(129, 182, 76, 0.55)',
      };
    }

    for (const target of legalTargets) {
      const occupied = hasAnyPieceAt(fen, target);
      styles[target] = {
        ...styles[target],
        backgroundImage: occupied
          ? `radial-gradient(circle, transparent 58%, rgba(29, 28, 26, 0.38) 62%, rgba(29, 28, 26, 0.38) 76%, transparent 80%)`
          : `radial-gradient(circle, rgba(29, 28, 26, 0.32) 20%, transparent 22%)`,
      };
    }

    if (hintSquare) {
      styles[hintSquare] = {
        ...styles[hintSquare],
        boxShadow: 'inset 0 0 0 4px #e5a00d',
        backgroundColor: 'rgba(229, 160, 13, 0.38)',
      };
    }

    if (wrongMove) {
      styles[wrongMove.from] = {
        backgroundColor: 'rgba(217, 72, 59, 0.45)',
      };
      styles[wrongMove.to] = {
        backgroundColor: 'rgba(217, 72, 59, 0.65)',
        boxShadow: 'inset 0 0 0 3px #d9483b',
      };
    }

    return styles;
  }, [fen, hintSquare, lastMove, legalTargets, palette, selectedSquare, wrongMove]);

  const arrows = useMemo(() => {
    const list: Array<{ startSquare: string; endSquare: string; color: string }> = [];
    if (hintArrow) {
      list.push({
        startSquare: hintArrow.from,
        endSquare: hintArrow.to,
        color: '#e5a00d',
      });
    }
    if (engineArrow) {
      list.push({
        startSquare: engineArrow.from,
        endSquare: engineArrow.to,
        color: 'rgba(129, 182, 76, 0.85)',
      });
    }
    return list;
  }, [engineArrow, hintArrow]);

  const handlePieceDrop = useCallback(
    ({ sourceSquare, targetSquare }: { sourceSquare: string; targetSquare: string | null }) => {
      if (!interactive || !targetSquare || sourceSquare === targetSquare) {
        return false;
      }
      setSelectedSquare(null);
      setLegalTargets([]);
      return onMoveAttempt(sourceSquare, targetSquare);
    },
    [interactive, onMoveAttempt],
  );

  const handleSquareClick = useCallback(
    ({ square }: { square: string }) => {
      if (!interactive) {
        return;
      }

      if (selectedSquare === square) {
        setSelectedSquare(null);
        setLegalTargets([]);
        return;
      }

      if (selectedSquare && legalTargets.includes(square)) {
        const from = selectedSquare;
        setSelectedSquare(null);
        setLegalTargets([]);
        onMoveAttempt(from, square);
        return;
      }

      if (getOwnPieceAt(fen, square, playerColor)) {
        setSelectedSquare(square);
        setLegalTargets(getLegalTargets(fen, square));
        return;
      }

      setSelectedSquare(null);
      setLegalTargets([]);
    },
    [fen, interactive, legalTargets, onMoveAttempt, playerColor, selectedSquare],
  );

  const canDragPiece = useCallback(
    ({ piece }: { piece: { pieceType: string } }) => {
      if (!interactive) {
        return false;
      }
      return piece.pieceType.startsWith(playerColor);
    },
    [interactive, playerColor],
  );

  return (
    <div
      className={`board-touch-lock relative aspect-square shrink-0 overflow-hidden rounded-[6px] shadow-[0_8px_28px_rgba(0,0,0,0.45)] ring-1 ring-white/10 ${sizeClassName}`}
      aria-label="Tabuleiro de xadrez"
    >
      <Chessboard
        options={{
          id: 'pchess-puzzle-board',
          position: fen,
          boardOrientation: orientation,
          allowDragging: interactive,
          allowDrawingArrows: false,
          showNotation: showCoordinates,
          showAnimations: true,
          animationDurationInMs: 180,
          clearArrowsOnPositionChange: false,
          darkSquareStyle: { backgroundColor: palette.dark },
          lightSquareStyle: { backgroundColor: palette.light },
          darkSquareNotationStyle: {
            color: palette.light,
            fontSize: '10px',
            fontWeight: 700,
          },
          lightSquareNotationStyle: {
            color: palette.dark,
            fontSize: '10px',
            fontWeight: 700,
          },
          squareStyles,
          arrows,
          boardStyle: {
            width: '100%',
            height: '100%',
          },
          canDragPiece,
          onPieceDrop: handlePieceDrop,
          onSquareClick: handleSquareClick,
        }}
      />
    </div>
  );
}
