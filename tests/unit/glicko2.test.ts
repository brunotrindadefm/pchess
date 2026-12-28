import { describe, expect, it } from 'vitest';
import { createInitialGlicko, updateGlicko2 } from '@/core';

describe('glicko2', () => {
  it('creates an initial rating with default RD 350 and volatility 0.06', () => {
    const g = createInitialGlicko(1200, 1000);
    expect(g.rating).toBe(1200);
    expect(g.rd).toBe(350);
    expect(g.volatility).toBe(0.06);
    expect(g.lastUpdatedAt).toBe(1000);

    const low = createInitialGlicko(100, 2000);
    expect(low.rating).toBe(400);
  });

  it('increases rating on win and decreases rating on loss', () => {
    const initial = createInitialGlicko(1200, 1000);

    const won = updateGlicko2(initial, 1200, 80, 1, 2000);
    expect(won.rating).toBeGreaterThan(initial.rating);
    expect(won.rd).toBeLessThan(initial.rd);
    expect(won.lastUpdatedAt).toBe(2000);

    const lost = updateGlicko2(initial, 1200, 80, 0, 2000);
    expect(lost.rating).toBeLessThan(initial.rating);
    expect(lost.rd).toBeLessThan(initial.rd);
  });

  it('gives a bigger gain when beating a stronger opponent', () => {
    const initial = { ...createInitialGlicko(1200, 0), rd: 150 };

    const beatEqual = updateGlicko2(initial, 1200, 75, 1, 1);
    const beatStrong = updateGlicko2(initial, 1600, 75, 1, 1);

    expect(beatStrong.rating - initial.rating).toBeGreaterThan(
      beatEqual.rating - initial.rating,
    );
  });

  it('converges RD down toward the floor of 45 after repeated games', () => {
    let current = createInitialGlicko(1500, 0);
    const startRd = current.rd;

    for (let i = 0; i < 60; i += 1) {
      const score: 0 | 1 = i % 2 === 0 ? 1 : 0;
      current = updateGlicko2(current, 1500, 75, score, i + 1);
    }

    expect(current.rd).toBeLessThan(startRd);
    expect(current.rd).toBeGreaterThanOrEqual(45);
    expect(current.rd).toBeLessThan(100);
  });

  it('clamps rating at minimum floor 400 on repeated losses', () => {
    let current = createInitialGlicko(420, 0);

    for (let i = 0; i < 15; i += 1) {
      current = updateGlicko2(current, 400, 75, 0, i + 1);
    }

    expect(current.rating).toBe(400);
    expect(current.rd).toBeGreaterThanOrEqual(45);
    expect(current.rd).toBeLessThanOrEqual(350);
  });
});
