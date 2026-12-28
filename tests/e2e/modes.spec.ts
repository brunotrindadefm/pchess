import { expect, test } from '@playwright/test';
import {
  assertNoUnexpectedErrors,
  attachErrorListeners,
  expectNoHorizontalOverflow,
  getBoard,
  getVisibleButton,
  isMobileViewport,
  navigateTo,
  waitForPlayerTurn,
} from './helpers';

test.describe('Game modes: Daily, Themes, Rush, and Review', () => {
  test('daily puzzle renders 7-day strip, switches days, and updates status indicator', async ({
    page,
  }) => {
    const errors = attachErrorListeners(page);
    try {
      await page.goto('/');
      await navigateTo(page, 'daily');
      await expect(getBoard(page)).toBeVisible();
      await waitForPlayerTurn(page);
      await expectNoHorizontalOverflow(page);

      const dayButtons = page
        .locator('main button[aria-pressed]')
        .and(page.locator(':visible'));
      await expect(dayButtons).toHaveCount(7);

      const todayBtn = page.getByRole('button', { name: 'Hoje' }).and(page.locator(':visible'));
      await expect(todayBtn).toBeVisible();
      await expect(todayBtn).toHaveAttribute('aria-pressed', 'true');

      // Switch to a previous day in the 7-day strip
      const otherDayBtn = dayButtons.first();
      await otherDayBtn.click();
      await expect(otherDayBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(todayBtn).toHaveAttribute('aria-pressed', 'false');
      await waitForPlayerTurn(page);

      // Reveal solution to mark this day as attempted/failed
      await getVisibleButton(page, 'Ver solução').click();
      await expect(
        page.getByText('Revisando lances da solução').and(page.locator(':visible')),
      ).toBeVisible();

      if (!isMobileViewport(page)) {
        await expect(page.getByText('Registrado como erro neste dia.')).toBeVisible();
      }
      // Both mobile and desktop show an error X icon inside the selected day pill
      await expect(otherDayBtn.locator('svg')).toBeVisible();

      assertNoUnexpectedErrors(errors);
    } finally {
      errors.dispose();
    }
  });

  test('themes mode filters in pt-BR and loads a themed puzzle', async ({ page }) => {
    const errors = attachErrorListeners(page);
    try {
      await page.goto('/');
      await navigateTo(page, 'themes');
      await expect(page.getByRole('heading', { name: 'Treino por tema' })).toBeVisible();
      await expectNoHorizontalOverflow(page);

      const searchInput = page.getByPlaceholder(/Buscar tema/i);
      await searchInput.fill('Garfo');

      const forkCard = page.getByRole('button', { name: /^Garfo\b/ });
      await expect(forkCard).toBeVisible();
      await expect(page.getByRole('button', { name: /Mate do Corredor/i })).toBeHidden();

      await forkCard.click();
      await expect(getBoard(page)).toBeVisible({ timeout: 10_000 });
      await waitForPlayerTurn(page);
      await expectNoHorizontalOverflow(page);

      if (!isMobileViewport(page)) {
        await expect(page.getByRole('heading', { name: 'Garfo' })).toBeVisible();
      }

      // Verify returning to theme catalog works
      if (!isMobileViewport(page)) {
        await page.getByRole('button', { name: 'Voltar aos temas' }).click();
      } else {
        await page.locator('main').getByRole('button', { name: /^Garfo$/ }).click();
      }
      await expect(page.getByRole('heading', { name: 'Treino por tema' })).toBeVisible();

      assertNoUnexpectedErrors(errors);
    } finally {
      errors.dispose();
    }
  });

  test('rush mode starts a session, shows active HUD, and ends or resets cleanly', async ({
    page,
  }) => {
    const errors = attachErrorListeners(page);
    try {
      await page.goto('/');
      await navigateTo(page, 'rush');
      await expect(page.getByRole('heading', { name: 'Puzzle Rush' })).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await expect(page.getByRole('button', { name: /3 min/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /Sobrevivência/i })).toBeVisible();

      await page.getByRole('button', { name: /3 min/i }).click();
      await expect(getBoard(page)).toBeVisible({ timeout: 10_000 });
      await waitForPlayerTurn(page);
      await expectNoHorizontalOverflow(page);

      // Verify timer/score HUD appears
      if (!isMobileViewport(page)) {
        const panel = page.locator('main aside');
        await expect(panel.getByRole('heading', { name: /Rush 3m/i })).toBeVisible();
        await expect(panel.getByText('Acertos', { exact: true })).toBeVisible();
        await expect(panel.getByText('Tempo', { exact: true })).toBeVisible();
        await expect(panel.getByText('Vidas', { exact: true })).toBeVisible();
        await expect(panel.getByText(/^[23]:\d{2}$/)).toBeVisible();

        // End cleanly via Encerrar button and return to modes start screen
        await panel.getByRole('button', { name: 'Encerrar' }).click();
        await expect(page.getByRole('heading', { name: /Fim da corrida/i })).toBeVisible();
        await page.getByRole('button', { name: 'Modos' }).click();
        await expect(page.getByRole('heading', { name: 'Puzzle Rush' })).toBeVisible();
      } else {
        // Mobile shows compact Rush HUD inside the top header and an Encerrar button in the sub-header
        const header = page.locator('header');
        await expect(header.getByText(/^[23]:\d{2}$/)).toBeVisible();
        await expect(header.getByText('0', { exact: true })).toBeVisible();

        await page.locator('main').getByRole('button', { name: 'Encerrar' }).click();
        await expect(page.getByRole('heading', { name: /Fim da corrida/i })).toBeVisible();
        await page.getByRole('button', { name: 'Modos' }).click();
        await expect(page.getByRole('heading', { name: 'Puzzle Rush' })).toBeVisible();
      }

      assertNoUnexpectedErrors(errors);
    } finally {
      errors.dispose();
    }
  });

  test('review mode renders empty state cleanly without errors', async ({ page }) => {
    const errors = attachErrorListeners(page);
    try {
      await page.goto('/');
      await navigateTo(page, 'review');
      await expect(page.getByRole('heading', { name: 'Tudo em dia!' })).toBeVisible();
      await expect(page.getByText(/Nenhum erro registrado ainda/i)).toBeVisible();
      await expectNoHorizontalOverflow(page);

      assertNoUnexpectedErrors(errors);
    } finally {
      errors.dispose();
    }
  });
});
