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
      await expect
        .poll(() => readBoardSignature(page), { timeout: 5_000 })
        .not.toBe(sigAtEnd);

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
    const loadedBucketRows: CompactRow[] = [];
    const onResponse = async (res: import('@playwright/test').Response) => {
      if (res.url().includes('/data/buckets/') && res.ok()) {
        try {
          const shard = (await res.json()) as { rows?: CompactRow[] };
          if (Array.isArray(shard.rows)) {
            loadedBucketRows.push(...shard.rows);
          }
        } catch {
          // Ignore non-JSON or aborted responses
        }
      }
    };
    page.on('response', onResponse);

    try {
      await page.goto('/');
      await expect(getBoard(page)).toBeVisible();
      await waitForPlayerTurn(page);

      // Wait until at least one bucket shard was fetched by the app
      await expect
        .poll(() => loadedBucketRows.length, { timeout: 10_000 })
        .toBeGreaterThan(0);

      // Narrow candidates by the puzzle rating displayed in the UI so matching stays < 50ms even on 150k datasets
      const ratingLocator = isMobileViewport(page)
        ? page.locator('main span.font-mono.tabular-nums').and(page.locator(':visible')).last()
        : page
            .locator('main aside')
            .getByText('Rating do puzzle')
            .locator('..')
            .locator('span.font-mono');
      const ratingText = (await ratingLocator.textContent())?.trim() ?? '';
      const displayedRating = Number.parseInt(ratingText, 10);

      const candidates = Number.isFinite(displayedRating)
        ? loadedBucketRows.filter((r) => r[3] === displayedRating)
        : loadedBucketRows;
      const pool = candidates.length > 0 ? candidates : loadedBucketRows;

      const byPostSetupSig = new Map<string, CompactRow>();
      for (const row of pool) {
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
          { timeout: 10_000, message: 'Could not match rendered board to loaded bucket puzzle' },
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
      page.off('response', onResponse);
      errors.dispose();
    }
  });

  test('supports desktop keyboard shortcuts and keeps 375x667 mobile controls unclipped with Stockfish', async ({
    page,
  }) => {
    const errors = attachErrorListeners(page);
    try {
      if (isMobileViewport(page)) {
        await page.setViewportSize({ width: 375, height: 667 });
        await page.goto('/');
        await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: 'Diário' }).click();
        await expect(getBoard(page)).toBeVisible();
        await waitForPlayerTurn(page);

        await getVisibleButton(page, 'Ver solução').click();
        await expect(
          page.getByText('Revisando lances da solução').and(page.locator(':visible')),
        ).toBeVisible();

        await getVisibleButton(page, 'Stockfish').click();
        await expect(getVisibleButton(page, 'Parar')).toBeVisible();

        const nextBtn = getVisibleButton(page, 'Outro dia');
        await expect(nextBtn).toBeVisible();
        const box = await nextBtn.boundingBox();
        expect(box).not.toBeNull();
        // BottomNav occupies the bottom 56px; bottom action buttons must fit cleanly above it.
        expect(box!.y + box!.height).toBeLessThanOrEqual(667 - 55);
        await expectNoHorizontalOverflow(page);
      } else {
        await page.goto('/');
        await expect(getBoard(page)).toBeVisible();
        await waitForPlayerTurn(page);

        await getVisibleButton(page, 'Ver solução').click();
        await expect(
          page.getByText('Revisando lances da solução').and(page.locator(':visible')),
        ).toBeVisible();

        const plyCounter = page
          .locator('span')
          .filter({ hasText: /^\d+\/\d+$/ })
          .and(page.locator(':visible'))
          .first();
        const endText = (await plyCounter.textContent())?.trim() ?? '';
        const [endPlyStr, totalPlyStr] = endText.split('/');
        const endPly = Number(endPlyStr);
        const totalPly = Number(totalPlyStr);

        // Move focus away from the button so Enter triggers next-puzzle navigation cleanly.
        await page.locator('body').click({ position: { x: 10, y: 10 } });
        await page.keyboard.press('ArrowLeft');
        await expect(plyCounter).toHaveText(`${endPly - 1}/${totalPly}`);

        await page.keyboard.press('ArrowRight');
        await expect(plyCounter).toHaveText(`${endPly}/${totalPly}`);

        await page.keyboard.press('Enter');
        await waitForPlayerTurn(page);
        await expect(getVisibleButton(page, 'Dica')).toBeVisible();
      }

      assertNoUnexpectedErrors(errors);
    } finally {
      errors.dispose();
    }
  });
});
