import { describe, expect, it, vi } from 'vitest';
import {
  formatEvalLabel,
  getFenTurn,
  parseUciBestMoveLine,
  parseUciInfoLine,
  parseUciMove,
  scoreToWhitePercent,
  StockfishClient,
  uciPvToSan,
  type WorkerLike,
} from '@/engine';
import type { EngineEval } from '@/types';

class MockWorker implements WorkerLike {
  public onmessage: ((event: { data: unknown }) => void) | null = null;
  public onerror: ((event: { message?: string; error?: unknown }) => void) | null = null;
  public sent: string[] = [];
  public terminated = false;

  public postMessage(message: string): void {
    this.sent.push(message);
  }

  public terminate(): void {
    this.terminated = true;
  }

  public emit(line: string): void {
    this.onmessage?.({ data: line });
  }

  public emitError(message = 'WASM load error'): void {
    this.onerror?.({ message });
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('uci-parser', () => {
  it('extracts side to move from FEN safely', () => {
    expect(getFenTurn('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')).toBe('w');
    expect(getFenTurn('6k1/2p2ppp/8/8/8/8/5PPP/RR4K1 b - - 0 1')).toBe('b');
    expect(getFenTurn('')).toBe('w');
    expect(getFenTurn('invalid')).toBe('w');
  });

  it('parses cp and mate info lines and normalizes to White perspective', () => {
    const cpWhite = parseUciInfoLine(
      'info depth 12 seldepth 18 multipv 1 score cp 145 nodes 10000 nps 50000 pv e2e4 e7e5 g1f3',
      'w',
    );
    expect(cpWhite).toEqual({
      depth: 12,
      multipv: 1,
      scoreCp: 145,
      mateIn: null,
      bound: 'exact',
      pv: ['e2e4', 'e7e5', 'g1f3'],
    });

    const cpBlack = parseUciInfoLine(
      'info depth 14 multipv 2 score cp 230 pv e7e5 g1f3 b8c6',
      'b',
    );
    expect(cpBlack).toEqual({
      depth: 14,
      multipv: 2,
      scoreCp: -230,
      mateIn: null,
      bound: 'exact',
      pv: ['e7e5', 'g1f3', 'b8c6'],
    });

    const mateWhite = parseUciInfoLine('info depth 10 multipv 1 score mate 3 pv b1b8', 'w');
    expect(mateWhite?.mateIn).toBe(3);
    expect(mateWhite?.scoreCp).toBeNull();

    const mateBlack = parseUciInfoLine('info depth 10 multipv 1 score mate 2 pv d8d1', 'b');
    expect(mateBlack?.mateIn).toBe(-2);
    expect(mateBlack?.scoreCp).toBeNull();

    const zeroBlack = parseUciInfoLine('info depth 8 multipv 1 score cp 0 pv a7a6', 'b');
    expect(Object.is(zeroBlack?.scoreCp, 0)).toBe(true);
  });

  it('detects lowerbound/upperbound flags and inverts for Black', () => {
    const lowerWhite = parseUciInfoLine(
      'info depth 9 multipv 1 score cp 120 lowerbound pv e2e4',
      'w',
    );
    expect(lowerWhite?.bound).toBe('lowerbound');

    const lowerBlack = parseUciInfoLine(
      'info depth 9 multipv 1 score cp 120 lowerbound pv e7e5',
      'b',
    );
    expect(lowerBlack?.bound).toBe('upperbound');
    expect(lowerBlack?.scoreCp).toBe(-120);
  });

  it('returns null for info string or malformed info lines', () => {
    expect(parseUciInfoLine('info string NNUE evaluation using nn-61e7af4bb97d.nnue')).toBeNull();
    expect(parseUciInfoLine('info depth 10 seldepth 12 nodes 5000')).toBeNull();
    expect(parseUciInfoLine('info score cp 50')).toBeNull();
    expect(parseUciInfoLine('info depth 10 score cp notanumber pv e2e4')).toBeNull();
    expect(parseUciInfoLine('readyok')).toBeNull();
    expect(parseUciInfoLine('')).toBeNull();
  });

  it('parses bestmove lines including ponder and sentinel values', () => {
    expect(parseUciBestMoveLine('bestmove e2e4 ponder e7e5')).toEqual({
      bestMove: 'e2e4',
      ponder: 'e7e5',
    });
    expect(parseUciBestMoveLine('bestmove e7e8q')).toEqual({
      bestMove: 'e7e8q',
      ponder: null,
    });
    expect(parseUciBestMoveLine('bestmove (none)')).toEqual({
      bestMove: null,
      ponder: null,
    });
    expect(parseUciBestMoveLine('bestmove 0000')).toEqual({
      bestMove: null,
      ponder: null,
    });
    expect(parseUciBestMoveLine('info depth 1 score cp 0')).toBeNull();
  });

  it('parses UCI moves safely', () => {
    expect(parseUciMove('e2e4')).toEqual({ from: 'e2', to: 'e4' });
    expect(parseUciMove('e7e8q')).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
    expect(parseUciMove('(none)')).toBeNull();
    expect(parseUciMove('invalid')).toBeNull();
    expect(parseUciMove(null)).toBeNull();
  });
});

describe('eval formatting & PV conversion', () => {
  it('formats centipawn and mate scores cleanly', () => {
    expect(formatEvalLabel({ scoreCp: 140, mateIn: null })).toBe('+1.4');
    expect(formatEvalLabel({ scoreCp: -80, mateIn: null })).toBe('-0.8');
    expect(formatEvalLabel({ scoreCp: 0, mateIn: null })).toBe('0.0');
    expect(formatEvalLabel({ scoreCp: 4, mateIn: null })).toBe('0.0');
    expect(formatEvalLabel({ scoreCp: -4, mateIn: null })).toBe('0.0');
    expect(formatEvalLabel({ scoreCp: null, mateIn: 3 })).toBe('M3');
    expect(formatEvalLabel({ scoreCp: null, mateIn: -2 })).toBe('-M2');
  });

  it('maps scores to smooth White bar percentages', () => {
    expect(scoreToWhitePercent({ scoreCp: 0, mateIn: null })).toBe(50);
    expect(scoreToWhitePercent({ scoreCp: 200, mateIn: null })).toBeGreaterThan(65);
    expect(scoreToWhitePercent({ scoreCp: -200, mateIn: null })).toBeLessThan(35);
    expect(scoreToWhitePercent({ scoreCp: 5000, mateIn: null })).toBeLessThanOrEqual(95);
    expect(scoreToWhitePercent({ scoreCp: -5000, mateIn: null })).toBeGreaterThanOrEqual(5);
    expect(scoreToWhitePercent({ scoreCp: null, mateIn: 4 })).toBe(100);
    expect(scoreToWhitePercent({ scoreCp: null, mateIn: -1 })).toBe(0);
  });

  it('converts UCI PV lines to readable SAN for White and Black without throwing', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(uciPvToSan(startFen, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], 4)).toBe(
      '1. e4 e5 2. Nf3 Nc6',
    );
    expect(uciPvToSan(startFen, ['e2e4', 'e7e5', 'g1f3'], 2)).toBe('1. e4 e5');

    const blackToMoveFen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2';
    expect(uciPvToSan(blackToMoveFen, ['g8f6', 'd1h5'], 2)).toBe('2... Nf6 3. Qh5');

    // Stops cleanly before illegal move and never throws on bad FEN
    expect(uciPvToSan(startFen, ['e2e4', 'e2e8'], 4)).toBe('1. e4');
    expect(uciPvToSan('not-a-fen', ['e2e4'])).toBe('');
    expect(uciPvToSan(startFen, [])).toBe('');
  });
});

describe('StockfishClient', () => {
  it('lazy-loads the worker, completes handshake, streams MultiPV lines, and completes on bestmove', async () => {
    const created: MockWorker[] = [];
    const client = new StockfishClient({
      multipv: 2,
      workerFactory: () => {
        const w = new MockWorker();
        created.push(w);
        return w;
      },
    });

    // No worker is created until analyze() / ensureReady() is invoked.
    expect(created).toHaveLength(0);

    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const updates: EngineEval[] = [];
    const analyzePromise = client.analyze(
      startFen,
      { depth: 14, movetime: 1500 },
      (ev) => updates.push(ev),
    );

    expect(created).toHaveLength(1);
    const worker = created[0];
    expect(worker.sent).toEqual(['uci']);

    worker.emit('uciok');
    expect(worker.sent).toContain('setoption name MultiPV value 2');
    expect(worker.sent).toContain('ucinewgame');
    expect(worker.sent).toContain('isready');

    worker.emit('readyok');
    await analyzePromise;

    expect(worker.sent).toContain(`position fen ${startFen}`);
    expect(worker.sent).toContain('go depth 14 movetime 1500');

    // Exact PV 1 and PV 2
    worker.emit('info depth 10 multipv 1 score cp 35 pv e2e4 e7e5');
    worker.emit('info depth 10 multipv 2 score cp 20 pv d2d4 d7d5');
    // Partial bound at higher depth should be ignored once exact exists
    worker.emit('info depth 11 multipv 1 score cp 90 lowerbound pv g1f3');

    const latestStream = updates[updates.length - 1];
    expect(latestStream.isComplete).toBe(false);
    expect(latestStream.lines).toHaveLength(2);
    expect(latestStream.lines[0].multipv).toBe(1);
    expect(latestStream.lines[0].scoreCp).toBe(35);
    expect(latestStream.lines[0].pv).toEqual(['e2e4', 'e7e5']);
    expect(latestStream.lines[1].multipv).toBe(2);
    expect(latestStream.lines[1].scoreCp).toBe(20);

    worker.emit('bestmove e2e4 ponder e7e5');
    const finalUpdate = updates[updates.length - 1];
    expect(finalUpdate.isComplete).toBe(true);
    expect(finalUpdate.bestMove).toBe('e2e4');
    expect(finalUpdate.fen).toBe(startFen);

    client.dispose();
    expect(worker.terminated).toBe(true);
    expect(worker.sent[worker.sent.length - 1]).toBe('quit');
  });

  it('cancels stale searches cleanly when switching FENs mid-analysis', async () => {
    const worker = new MockWorker();
    const client = new StockfishClient({
      workerFactory: () => worker,
    });

    const fen1 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const fen2 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

    const updates1: EngineEval[] = [];
    const updates2: EngineEval[] = [];

    const p1 = client.analyze(fen1, {}, (ev) => updates1.push(ev));
    worker.emit('uciok');
    worker.emit('readyok');
    await p1;

    worker.emit('info depth 8 multipv 1 score cp 30 pv e2e4');
    expect(updates1).toHaveLength(1);

    // Switch to fen2 while fen1 is still searching
    const p2 = client.analyze(fen2, {}, (ev) => updates2.push(ev));
    await flushMicrotasks();

    // Must stop previous search and wait for readyok barrier before sending fen2
    expect(worker.sent).toContain('stop');
    expect(worker.sent.filter((cmd) => cmd === `position fen ${fen2}`)).toHaveLength(0);

    // Stale info and bestmove from fen1 must be ignored
    worker.emit('info depth 9 multipv 1 score cp 40 pv d2d4');
    worker.emit('bestmove d2d4');
    expect(updates1).toHaveLength(1);
    expect(updates2).toHaveLength(0);

    // Complete readyok barrier -> fen2 starts
    worker.emit('readyok');
    await p2;
    expect(worker.sent).toContain(`position fen ${fen2}`);

    // Score reported from Black's turn (+50cp for Black -> -50cp for White)
    worker.emit('info depth 10 multipv 1 score cp 50 pv e7e5');
    expect(updates2).toHaveLength(1);
    expect(updates2[0].fen).toBe(fen2);
    expect(updates2[0].lines[0].scoreCp).toBe(-50);

    client.dispose();
  });

  it('waits for all pending readyok barriers across rapid back-to-back analyze() calls', async () => {
    const worker = new MockWorker();
    const client = new StockfishClient({
      workerFactory: () => worker,
    });

    const fen1 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const fen2 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const fen3 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

    const updates3: EngineEval[] = [];

    const p1 = client.analyze(fen1, {}, () => {});
    worker.emit('uciok');
    worker.emit('readyok');
    await p1;

    // Rapidly supersede fen1 -> fen2 -> fen3 before any readyok returns.
    const p2 = client.analyze(fen2, {}, () => {});
    await flushMicrotasks();
    const p3 = client.analyze(fen3, {}, (ev) => updates3.push(ev));
    await flushMicrotasks();

    // Two `isready` barriers were issued (after handshake).
    expect(worker.sent.filter((cmd) => cmd === 'isready')).toHaveLength(3);
    expect(worker.sent.filter((cmd) => cmd === `position fen ${fen3}`)).toHaveLength(0);

    // First readyok must NOT release fen3 yet (pendingReadyCount drops 2 -> 1).
    worker.emit('readyok');
    await flushMicrotasks();
    expect(worker.sent.filter((cmd) => cmd === `position fen ${fen2}`)).toHaveLength(0);
    expect(worker.sent.filter((cmd) => cmd === `position fen ${fen3}`)).toHaveLength(0);

    // Second readyok drops pendingReadyCount 1 -> 0 and starts only fen3.
    worker.emit('readyok');
    await Promise.all([p2, p3]);
    expect(worker.sent.filter((cmd) => cmd === `position fen ${fen2}`)).toHaveLength(0);
    expect(worker.sent.filter((cmd) => cmd === `position fen ${fen3}`)).toHaveLength(1);

    worker.emit('info depth 12 multipv 1 score cp 45 pv g1f3');
    expect(updates3).toHaveLength(1);
    expect(updates3[0].fen).toBe(fen3);
    expect(updates3[0].lines[0].scoreCp).toBe(45);

    client.dispose();
  });

  it('reports graceful pt-BR error when worker fails to initialize', async () => {
    const onError = vi.fn();
    const client = new StockfishClient({
      workerFactory: () => {
        throw new Error('boom');
      },
    });

    await expect(
      client.analyze(
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        {},
        () => {},
        onError,
      ),
    ).rejects.toThrow(/Stockfish/);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toMatch(/Não foi possível carregar o Stockfish/);
  });

  it('reports graceful pt-BR error when worker emits an error event during handshake', async () => {
    const worker = new MockWorker();
    const onError = vi.fn();
    const client = new StockfishClient({
      workerFactory: () => worker,
    });

    const promise = client.analyze(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      {},
      () => {},
      onError,
    );
    worker.emitError('wasm 404');

    await expect(promise).rejects.toThrow(/Stockfish/);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(worker.terminated).toBe(true);
  });
});
