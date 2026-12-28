import type { GlickoRating } from '@/types';

const GLICKO2_SCALE = 173.7178;
const TAU = 0.5;
const EPSILON = 1e-6;
const MIN_RATING = 400;
const MIN_RD = 45;
const MAX_RD = 350;
const DEFAULT_RATING = 1200;
const DEFAULT_RD = 350;
const DEFAULT_VOLATILITY = 0.06;
const MAX_VOLATILITY_ITERATIONS = 100;

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function expectedScore(mu: number, muJ: number, phiJ: number): number {
  return 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));
}

function clampRd(rd: number): number {
  return Math.max(MIN_RD, Math.min(MAX_RD, rd));
}

/**
 * Creates a fresh Glicko-2 rating profile for a new player.
 */
export function createInitialGlicko(
  initialRating: number = DEFAULT_RATING,
  now: number = Date.now(),
): GlickoRating {
  return {
    rating: Math.max(MIN_RATING, initialRating),
    rd: DEFAULT_RD,
    volatility: DEFAULT_VOLATILITY,
    lastUpdatedAt: now,
  };
}

/**
 * Standard Mark Glickman Glicko-2 single-game update (tau = 0.5).
 * Rating is floored at 400 and RD is clamped to [45, 350].
 */
export function updateGlicko2(
  player: GlickoRating,
  opponentRating: number,
  opponentRd: number,
  score: 0 | 1,
  now: number = Date.now(),
): GlickoRating {
  const mu = (player.rating - 1500) / GLICKO2_SCALE;
  const phi = clampRd(player.rd) / GLICKO2_SCALE;
  const sigma = player.volatility > 0 ? player.volatility : DEFAULT_VOLATILITY;

  const muJ = (opponentRating - 1500) / GLICKO2_SCALE;
  const phiJ = clampRd(opponentRd) / GLICKO2_SCALE;

  const gPhiJ = g(phiJ);
  const eVal = expectedScore(mu, muJ, phiJ);
  const v = 1 / (gPhiJ * gPhiJ * eVal * (1 - eVal));
  const delta = v * gPhiJ * (score - eVal);

  // Step 5: Compute new volatility via the Illinois algorithm.
  const a = Math.log(sigma * sigma);
  const deltaSq = delta * delta;
  const phiSq = phi * phi;
  const tauSq = TAU * TAU;

  const f = (x: number): number => {
    const ex = Math.exp(x);
    const denom = phiSq + v + ex;
    return (ex * (deltaSq - phiSq - v - ex)) / (2 * denom * denom) - (x - a) / tauSq;
  };

  let capA = a;
  let capB: number;
  if (deltaSq > phiSq + v) {
    capB = Math.log(deltaSq - phiSq - v);
  } else {
    let k = 1;
    while (f(a - k * TAU) < 0 && k < MAX_VOLATILITY_ITERATIONS) {
      k += 1;
    }
    capB = a - k * TAU;
  }

  let fA = f(capA);
  let fB = f(capB);
  let iterations = 0;

  while (Math.abs(capB - capA) > EPSILON && iterations < MAX_VOLATILITY_ITERATIONS) {
    const denom = fB - fA;
    if (denom === 0) {
      break;
    }
    const capC = capA + ((capA - capB) * fA) / denom;
    const fC = f(capC);

    if (fC * fB <= 0) {
      capA = capB;
      fA = fB;
    } else {
      fA /= 2;
    }

    capB = capC;
    fB = fC;
    iterations += 1;
  }

  const sigmaPrime = Math.exp(capA / 2);

  // Step 6: Update rating deviation to pre-rating period value.
  const phiStar = Math.sqrt(phiSq + sigmaPrime * sigmaPrime);

  // Step 7: Update rating and RD.
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muPrime = mu + phiPrime * phiPrime * gPhiJ * (score - eVal);

  // Step 8: Convert back to Glicko scale and apply bounds.
  const nextRating = Math.max(MIN_RATING, muPrime * GLICKO2_SCALE + 1500);
  const nextRd = clampRd(phiPrime * GLICKO2_SCALE);

  return {
    rating: nextRating,
    rd: nextRd,
    volatility: sigmaPrime,
    lastUpdatedAt: now,
  };
}
