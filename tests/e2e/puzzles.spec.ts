import { expect, test } from '@playwright/test';
import { Chess } from 'chess.js';
import {
  assertNoUnexpectedErrors,
  attachErrorListeners,
  expectNoHorizontalOverflow,
  getBoard,
  getSquare,
  getVisibleButton,
  isMobileViewport,
  readBoardPieces,
  readBoardSignature,
  waitForPlayerTurn,
} from './helpers';

type CompactRow = [string, string, string, number, number, number[], string];

function boardMapFromFen(fen: string): Record<string, string> {
  const chess = new Chess(fen);
  const map: Record<string, string> = {};
  const board = chess.board();
  for (const row of board) {
    for (const cell of row) {
      if (!cell) continue;
      map[cell.square] = `${cell.color}${cell.type.toUpperCase()}`;
    }
  }
  return map;
}

function signatureFromMap(map: Record<string, string>): string {
  return Object.entries(map)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sq, p]) => `${sq}:${p}`)
    .join(',');
}

test.describe('Ranked puzzles flow & responsiveness', () => {
  test('loads ranked puzzle cleanly with rating, streak, and no horizontal overflow', async ({
    page,
  }) => {
    const errors = attachErrorListeners(page);
    try {
      await page.goto('/');
      await expect(getBoard(page)).toBeVisible();
      await waitForPlayerTurn(page);
      await expectNoHorizontalOverflow(page);

      if (!isMobileViewport(page)) {
        const panel = page.locator('main aside');
        await expect(panel.getByRole('heading', { name: 'Ranqueado' })).toBeVisible();
        await expect(panel.getByText('Rating', { exact: true })).toBeVisible();
        await expect(panel.getByText('Sequência', { exact: true })).toBeVisible();
        await expect(panel.getByText('Recorde', { exact: true })).toBeVisible();
      } else {
        await expect(page.locator('header').getByText(/\d{3,4}/)).toBeVisible();
      }

      assertNoUnexpectedErrors(errors);
    } finally {
      errors.dispose();
    }
  });

  test('supports hint, reveal solution, move navigation, retry, and next puzzle', async ({
    page,
  }) => {
    const errors = attachErrorListeners(page);
    try {
      await page.goto('/');
      await expect(getBoard(page)).toBeVisible();
      await waitForPlayerTurn(page);

      // Hint -> Mostrar lance
      const hintBtn = getVisibleButton(page, 'Dica');
      await expect(hintBtn).toBeVisible();
      await hintBtn.click();

      const showMoveBtn = getVisibleButton(page, 'Mostrar lance');
      await expect(showMoveBtn).toBeVisible();
      await showMoveBtn.click();

      // Reveal solution -> analyzing state
      await getVisibleButton(page, 'Ver solução').click();
      await expect(
        page.getByText('Revisando lances da solução').and(page.locator(':visible')),
      ).toBeVisible();

      const plyCounter = page.locator('span').filter({ hasText: /^\d+\/\d+$/ }).and(page.locator(':visible')).first();
      await expect(plyCounter).toBeVisible();
      const endText = (await plyCounter.textContent())?.trim() ?? '';
      const [endPlyStr, totalPlyStr] = endText.split('/');
      const endPly = Number(endPlyStr);
      const totalPly = Number(totalPlyStr);
      expect(totalPly).toBeGreaterThanOrEqual(2);
      expect(endPly).toBe(totalPly);

      // Navigate back and forward through solution moves
      const backBtn = isMobileViewport(page)
        ? page.getByRole('button', { name: 'Lance anterior' })
        : page.locator('main aside').getByRole('button', { name: 'Anterior', exact: true });
      const forwardBtn = isMobileViewport(page)
        ? page.getByRole('button', { name: 'Próximo lance' })
        : page.locator('main aside div.justify-between').getByRole('button', { name: 'Próximo', exact: true });

      const sigAtEnd = await readBoardSignature(page);
      await backBtn.click();
      await expect(plyCounter).toHaveText(`${endPly - 1}/${totalPly}`);
      const sigAfterBack = await readBoardSignature(page);
      expect(sigAfterBack).not.toBe(sigAtEnd);

      await forwardBtn.click();
      await expect(plyCounter).toHaveText(`${endPly}/${totalPly}`);

      // Retry resets puzzle back to player's turn
      await getVisibleButton(page, 'Tentar novamente').click();
      await waitForPlayerTurn(page);
      await expect(getVisibleButton(page, 'Dica')).toBeVisible();

      // Reveal again and load next puzzle
      await getVisibleButton(page, 'Ver solução').click();
      await expect(
        page.getByText('Revisando lances da solução').and(page.locator(':visible')),
      ).toBeVisible();

      const nextActionBtn = isMobileViewport(page)
        ? page.getByRole('button', { name: 'Próximo', exact: true }).and(page.locator(':visible'))
        : page.locator('main aside div.border-t').getByRole('button', { name: 'Próximo', exact: true });
      await nextActionBtn.click();
      await waitForPlayerTurn(page);
      await expect(getVisibleButton(page, 'Dica')).toBeVisible();

      assertNoUnexpectedErrors(errors);
    } finally {
      errors.dispose();
    }
  });

  test('solves a ranked puzzle by clicking the actual solution squares', async ({ page }) => {
    const errors = attachErrorListeners(page);
    try {
      await page.goto('/');
      await expect(getBoard(page)).toBeVisible();
      await waitForPlayerTurn(page);

      // Load sample buckets once and build a post-setup position signature lookup map
      const allRows = await page.evaluate(async () => {
        const manifestRes = await fetch('/data/manifest.json');
        const manifest = (await manifestRes.json()) as { buckets: Record<string, unknown> };
        const rows: CompactRow[] = [];
        for (const key of Object.keys(manifest.buckets)) {
          const res = await fetch(`/data/buckets/${key}.json`);
          const shard = (await res.json()) as { rows: CompactRow[] };
          rows.push(...shard.rows);
        }
        return rows;
      });

      const byPostSetupSig = new Map<string, CompactRow>();
      for (const row of allRows) {
        const chess = new Chess(row[1]);
        const uciMoves = row[2].trim().split(/\s+/);
        const setup = uciMoves[0];
        chess.move({
          from: setup.slice(0, 2),
          to: setup.slice(2, 4),
          promotion: setup[4] || undefined,
        });
        byPostSetupSig.set(signatureFromMap(boardMapFromFen(chess.fen())), row);
      }

      // Poll briefly until the setup move animation completes and DOM matches the post-setup FEN
      let matchedRow: CompactRow | null = null;
      await expect
        .poll(
          async () => {
            const sig = signatureFromMap(await readBoardPieces(page));
            matchedRow = byPostSetupSig.get(sig) ?? null;
            return matchedRow !== null;
          },
          { timeout: 10_000, message: 'Could not match rendered board to any sample puzzle' },
        )
        .toBe(true);

      const solutionMoves = matchedRow![2].trim().split(/\s+/);

      // Play each player move (odd indices: 1, 3, 5, ...)
      for (let i = 1; i < solutionMoves.length; i += 2) {
        const uci = solutionMoves[i];
        const from = uci.slice(0, 2);
        const to = uci.slice(2, 4);
        const promo = uci[4];

        await waitForPlayerTurn(page);
        await getSquare(page, from).click();
        await getSquare(page, to).click();

        if (promo) {
          const promoDialog = page.getByRole('dialog');
          const promoMap: Record<string, string> = {
            q: 'Dama',
            r: 'Torre',
            b: 'Bispo',
            n: 'Cavalo',
          };
          await promoDialog.getByRole('button', { name: promoMap[promo] ?? 'Dama' }).click();
        }
      }

      await expect(
        page.getByText('Excelente! Puzzle resolvido').and(page.locator(':visible')),
      ).toBeVisible({ timeout: 10_000 });

      // Clean rating gain indicator should be visible (+N)
      await expect(
        page.getByText(/^\+\d+$/).and(page.locator(':visible')).first(),
      ).toBeVisible();

      assertNoUnexpectedErrors(errors);
    } finally {
      errors.dispose();
    }
  });
});
