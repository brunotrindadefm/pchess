import type { EngineEval, EngineLine } from '@/types';
import {
  getFenTurn,
  parseUciBestMoveLine,
  parseUciInfoLine,
} from './uci-parser';

export const DEFAULT_STOCKFISH_WORKER_URL = '/engine/stockfish-lite-single.js';
export const DEFAULT_MULTI_PV = 2;
export const DEFAULT_ANALYSIS_DEPTH = 14;
export const DEFAULT_ANALYSIS_MOVETIME_MS = 1500;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 15_000;

export interface WorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { message?: string; error?: unknown }) => void) | null;
  postMessage(message: string): void;
  terminate(): void;
}

export interface StockfishAnalyzeOptions {
  depth?: number;
  movetime?: number;
  multipv?: number;
  /** Sends `ucinewgame` before searching to clear transposition tables. */
  newGame?: boolean;
}

export interface StockfishClientOptions {
  workerUrl?: string;
  workerFactory?: () => WorkerLike;
  multipv?: number;
  handshakeTimeoutMs?: number;
}

interface ActiveSearch {
  token: number;
  fen: string;
  turn: 'w' | 'b';
  lines: Map<number, EngineLine>;
  exactDepthByPv: Map<number, number>;
  maxDepth: number;
  onUpdate: (evaluation: EngineEval) => void;
  onError?: (message: string) => void;
  started: boolean;
}

const ERR_UNSUPPORTED =
  'Seu navegador não suporta análise local com Stockfish (Web Worker).';
const ERR_LOAD_FAILED =
  'Não foi possível carregar o Stockfish. Verifique sua conexão e tente novamente.';
const ERR_HANDSHAKE_TIMEOUT =
  'O Stockfish demorou muito para iniciar. Tente novamente.';

function defaultWorkerFactory(url: string): WorkerLike {
  if (typeof Worker === 'undefined') {
    throw new Error(ERR_UNSUPPORTED);
  }
  const nativeWorker = new Worker(url);
  let onMessageHandler: ((event: { data: unknown }) => void) | null = null;
  let onErrorHandler: ((event: { message?: string; error?: unknown }) => void) | null = null;

  return {
    get onmessage() {
      return onMessageHandler;
    },
    set onmessage(handler) {
      onMessageHandler = handler;
      nativeWorker.onmessage = handler
        ? (event: MessageEvent<unknown>) => handler({ data: event.data })
        : null;
    },
    get onerror() {
      return onErrorHandler;
    },
    set onerror(handler) {
      onErrorHandler = handler;
      nativeWorker.onerror = handler
        ? (event: ErrorEvent) => handler({ message: event.message, error: event.error })
        : null;
    },
    postMessage: (message: string) => nativeWorker.postMessage(message),
    terminate: () => nativeWorker.terminate(),
  };
}

/**
 * Lazy-loading UCI client wrapping the single-threaded Stockfish 19 WASM Web Worker.
 * Uses a generation token and `stop` + `isready` barrier so rapid FEN changes never
 * leak stale evaluations into the active position.
 */
export class StockfishClient {
  private readonly workerUrl: string;
  private readonly workerFactory: () => WorkerLike;
  private readonly defaultMultiPv: number;
  private readonly handshakeTimeoutMs: number;

  private worker: WorkerLike | null = null;
  private readyPromise: Promise<void> | null = null;
  private isReady = false;
  private uciOkReceived = false;
  private configuredMultiPv: number;
  private disposed = false;

  private handshakeResolve: (() => void) | null = null;
  private handshakeReject: ((error: Error) => void) | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;

  private idleWaiters: Array<() => void> = [];
  private pendingReadyCount = 0;
  private isSearching = false;
  private generation = 0;
  private activeSearch: ActiveSearch | null = null;

  constructor(options: StockfishClientOptions = {}) {
    this.workerUrl = options.workerUrl ?? DEFAULT_STOCKFISH_WORKER_URL;
    this.workerFactory =
      options.workerFactory ?? (() => defaultWorkerFactory(this.workerUrl));
    this.defaultMultiPv = options.multipv ?? DEFAULT_MULTI_PV;
    this.configuredMultiPv = this.defaultMultiPv;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
  }

  /**
   * Lazily spawns the Worker and performs the `uci` -> `uciok` -> `setoption` -> `isready` -> `readyok` handshake.
   */
  public ensureReady(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('Engine encerrada.'));
    }
    if (this.isReady && this.worker) {
      return Promise.resolve();
    }
    if (this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.handshakeResolve = resolve;
      this.handshakeReject = reject;

      try {
        const worker = this.workerFactory();
        this.worker = worker;
        this.uciOkReceived = false;
        this.isReady = false;

        worker.onmessage = (event) => {
          const text = typeof event.data === 'string' ? event.data : String(event.data ?? '');
          const lines = text.split(/\r?\n/);
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (line) {
              this.handleMessage(line);
            }
          }
        };

        worker.onerror = () => {
          this.handleWorkerFailure(new Error(ERR_LOAD_FAILED));
        };

        this.handshakeTimer = setTimeout(() => {
          this.handleWorkerFailure(new Error(ERR_HANDSHAKE_TIMEOUT));
        }, this.handshakeTimeoutMs);

        worker.postMessage('uci');
      } catch (err) {
        const error =
          err instanceof Error && err.message === ERR_UNSUPPORTED
            ? err
            : new Error(ERR_LOAD_FAILED);
        this.handleWorkerFailure(error);
      }
    });

    return this.readyPromise;
  }

  /**
   * Starts analyzing `fen`, cancelling any prior in-flight search.
   * Returns the request token associated with this analysis run.
   */
  public async analyze(
    fen: string,
    options: StockfishAnalyzeOptions = {},
    onUpdate: (evaluation: EngineEval) => void,
    onError?: (message: string) => void,
  ): Promise<number> {
    if (this.disposed) {
      return -1;
    }

    const token = ++this.generation;
    const prevSearching = this.isSearching;

    const search: ActiveSearch = {
      token,
      fen,
      turn: getFenTurn(fen),
      lines: new Map(),
      exactDepthByPv: new Map(),
      maxDepth: 0,
      onUpdate,
      onError,
      started: false,
    };
    this.activeSearch = search;

    // Immediately ask the engine to halt any previous search.
    if (prevSearching && this.worker && this.isReady) {
      this.safePost('stop');
    }

    try {
      await this.ensureReady();
    } catch (err) {
      if (this.disposed || this.generation !== token) {
        return token;
      }
      this.activeSearch = null;
      const message = err instanceof Error ? err.message : ERR_LOAD_FAILED;
      onError?.(message);
      throw err;
    }

    if (this.disposed || this.generation !== token || !this.worker) {
      return token;
    }

    // If a prior search or ready barrier is in flight, synchronize with `isready` -> `readyok`
    // before sending the new `position fen` + `go` commands so Stockfish cannot interleave old output.
    if (this.isSearching || this.pendingReadyCount > 0) {
      await this.waitForIdle();
      if (this.disposed || this.generation !== token || !this.worker) {
        return token;
      }
    }

    const targetMultiPv = Math.max(1, options.multipv ?? this.defaultMultiPv);
    if (targetMultiPv !== this.configuredMultiPv) {
      this.configuredMultiPv = targetMultiPv;
      this.safePost(`setoption name MultiPV value ${targetMultiPv}`);
    }

    if (options.newGame) {
      this.safePost('ucinewgame');
    }

    search.started = true;
    this.isSearching = true;
    this.safePost(`position fen ${fen}`);

    const depth = options.depth ?? DEFAULT_ANALYSIS_DEPTH;
    const movetime = options.movetime ?? DEFAULT_ANALYSIS_MOVETIME_MS;
    this.safePost(`go depth ${depth} movetime ${movetime}`);

    return token;
  }

  /**
   * Stops the active search and invalidates any pending callbacks from it.
   */
  public stop(): void {
    this.generation += 1;
    this.activeSearch = null;
    if (this.isSearching && this.worker && this.isReady) {
      this.safePost('stop');
    }
  }

  /**
   * Terminates the Worker and frees all resources. Safe to call multiple times.
   */
  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.generation += 1;
    this.activeSearch = null;
    this.clearHandshakeTimer();

    if (this.handshakeReject) {
      this.handshakeReject(new Error('Engine encerrada.'));
      this.handshakeResolve = null;
      this.handshakeReject = null;
    }
    this.pendingReadyCount = 0;
    this.flushIdleWaiters();
    this.terminateWorker();
  }

  private safePost(cmd: string): void {
    try {
      this.worker?.postMessage(cmd);
    } catch {
      // Ignore postMessage failures during teardown.
    }
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer !== null) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private waitForIdle(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.pendingReadyCount += 1;
      this.idleWaiters.push(resolve);
      this.safePost('isready');
    });
  }

  private flushIdleWaiters(): void {
    if (this.idleWaiters.length === 0) {
      return;
    }
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) {
      resolve();
    }
  }

  private handleWorkerFailure(error: Error): void {
    this.clearHandshakeTimer();
    const active = this.activeSearch;
    this.activeSearch = null;
    this.isReady = false;
    this.uciOkReceived = false;
    this.isSearching = false;
    this.pendingReadyCount = 0;
    this.readyPromise = null;

    this.terminateWorker();

    if (this.handshakeReject) {
      const reject = this.handshakeReject;
      this.handshakeResolve = null;
      this.handshakeReject = null;
      reject(error);
    } else if (active) {
      active.onError?.(error.message);
    }

    this.flushIdleWaiters();
  }

  private terminateWorker(): void {
    const worker = this.worker;
    this.worker = null;
    if (!worker) {
      return;
    }
    worker.onmessage = null;
    worker.onerror = null;
    try {
      worker.postMessage('quit');
    } catch {
      // Ignore errors when posting quit to a terminating worker.
    }
    try {
      worker.terminate();
    } catch {
      // Ignore errors on terminate.
    }
  }

  private handleMessage(line: string): void {
    if (this.disposed) {
      return;
    }

    // Phase 1: UCI handshake
    if (!this.isReady) {
      if (line === 'uciok' && !this.uciOkReceived) {
        this.uciOkReceived = true;
        this.configuredMultiPv = this.defaultMultiPv;
        this.safePost(`setoption name MultiPV value ${this.defaultMultiPv}`);
        this.safePost('ucinewgame');
        this.safePost('isready');
        return;
      }

      if (line === 'readyok' && this.uciOkReceived) {
        this.clearHandshakeTimer();
        this.isReady = true;
        this.readyPromise = Promise.resolve();
        const resolve = this.handshakeResolve;
        this.handshakeResolve = null;
        this.handshakeReject = null;
        resolve?.();
      }
      return;
    }

    // Synchronization barrier after `stop`: only unblock once all pending `isready` barriers clear.
    if (line === 'readyok') {
      if (this.pendingReadyCount > 0) {
        this.pendingReadyCount -= 1;
      }
      if (this.pendingReadyCount === 0) {
        this.isSearching = false;
        this.flushIdleWaiters();
      }
      return;
    }

    // Active search output
    const bestMove = parseUciBestMoveLine(line);
    if (bestMove) {
      if (this.pendingReadyCount === 0) {
        this.isSearching = false;
      }
      const search = this.activeSearch;
      if (search && search.started && search.token === this.generation) {
        this.activeSearch = null;
        search.onUpdate({
          fen: search.fen,
          depth: search.maxDepth,
          bestMove: bestMove.bestMove,
          lines: this.sortedLines(search),
          isComplete: true,
        });
      }
      return;
    }

    const search = this.activeSearch;
    if (!search || !search.started || search.token !== this.generation) {
      return;
    }

    const parsed = parseUciInfoLine(line, search.turn);
    if (!parsed) {
      return;
    }

    const existingExactDepth = search.exactDepthByPv.get(parsed.multipv);
    if (parsed.bound !== 'exact' && existingExactDepth !== undefined) {
      // Preserve exact scores over partial lowerbound/upperbound notifications.
      return;
    }

    if (parsed.bound === 'exact') {
      search.exactDepthByPv.set(parsed.multipv, parsed.depth);
    }

    const engineLine: EngineLine = {
      multipv: parsed.multipv,
      depth: parsed.depth,
      scoreCp: parsed.scoreCp,
      mateIn: parsed.mateIn,
      pv: parsed.pv,
    };

    search.lines.set(parsed.multipv, engineLine);
    if (parsed.depth > search.maxDepth) {
      search.maxDepth = parsed.depth;
    }

    search.onUpdate({
      fen: search.fen,
      depth: search.maxDepth,
      bestMove: search.lines.get(1)?.pv[0] ?? null,
      lines: this.sortedLines(search),
      isComplete: false,
    });
  }

  private sortedLines(search: ActiveSearch): EngineLine[] {
    return Array.from(search.lines.values()).sort((a, b) => a.multipv - b.multipv);
  }
}
