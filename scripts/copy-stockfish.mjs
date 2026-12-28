import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const stockfishDir = resolve(rootDir, 'node_modules/stockfish');
const outDir = resolve(rootDir, 'public/engine');

const candidateSubdirs = ['bin', 'src', '.'];

function findLiteSinglePair() {
  for (const sub of candidateSubdirs) {
    const dir = resolve(stockfishDir, sub);
    if (!existsSync(dir)) continue;

    const entries = readdirSync(dir);
    const jsFile = entries.find((name) => /^stockfish.*lite-single\.js$/i.test(name));
    const wasmFile = entries.find((name) => /^stockfish.*lite-single\.wasm$/i.test(name));

    if (jsFile && wasmFile) {
      return {
        jsSrc: join(dir, jsFile),
        wasmSrc: join(dir, wasmFile),
      };
    }
  }
  return null;
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes.toLocaleString('en-US')} B)`;
  }
  return `${(bytes / 1024).toFixed(1)} KB (${bytes.toLocaleString('en-US')} B)`;
}

const pair = findLiteSinglePair();
if (!pair) {
  console.error(
    '[copy-stockfish] Could not locate stockfish lite-single JS + WASM files inside node_modules/stockfish/{bin,src}.',
  );
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

const jsDest = resolve(outDir, 'stockfish-lite-single.js');
const wasmDest = resolve(outDir, 'stockfish-lite-single.wasm');

copyFileSync(pair.jsSrc, jsDest);
copyFileSync(pair.wasmSrc, wasmDest);

if (!existsSync(jsDest) || !existsSync(wasmDest)) {
  console.error('[copy-stockfish] Destination files missing after copy.');
  process.exit(1);
}

const jsSize = statSync(jsDest).size;
const wasmSize = statSync(wasmDest).size;

if (jsSize === 0 || wasmSize === 0) {
  console.error('[copy-stockfish] Copied Stockfish file is empty.');
  process.exit(1);
}

console.log(`[copy-stockfish] Copied ${pair.jsSrc} -> ${jsDest} (${formatSize(jsSize)})`);
console.log(`[copy-stockfish] Copied ${pair.wasmSrc} -> ${wasmDest} (${formatSize(wasmSize)})`);
