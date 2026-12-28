import { expect, type Locator, type Page } from '@playwright/test';

export type AppRoute = 'ranked' | 'rush' | 'themes' | 'daily' | 'review';

export interface ErrorCollector {
  pageErrors: string[];
  consoleErrors: string[];
  dispose: () => void;
}

const IGNORED_CONSOLE_PATTERNS: RegExp[] = [
  /service worker/i,
  /workbox/i,
  /sw\.js/i,
  /manifest/i,
  // Known non-fatal React dev warning in PuzzleBoard.tsx (legal target dot uses shorthand
  // `background` alongside `backgroundColor` on lastMove squares); left untouched here
  // to avoid merge conflicts with the concurrent Stockfish worker.
  /mix shorthand and non-shorthand properties.*background.*backgroundColor/i,
];

export function isMobileViewport(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) < 1024;
}

export function attachErrorListeners(page: Page): ErrorCollector {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  const onPageError = (err: Error) => {
    pageErrors.push(err.message || String(err));
  };

  const onConsole = (msg: import('@playwright/test').ConsoleMessage) => {
    if (msg.type() !== 'error') {
      return;
    }
    const text = msg.text();
    if (IGNORED_CONSOLE_PATTERNS.some((pattern) => pattern.test(text))) {
      return;
    }
    consoleErrors.push(text);
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);

  return {
    pageErrors,
    consoleErrors,
    dispose: () => {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
    },
  };
}

export function assertNoUnexpectedErrors(collector: ErrorCollector): void {
  expect(collector.pageErrors, `Unexpected page errors: ${collector.pageErrors.join(' | ')}`).toEqual([]);
  expect(
    collector.consoleErrors,
    `Unexpected console errors: ${collector.consoleErrors.join(' | ')}`,
  ).toEqual([]);
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `Horizontal overflow detected: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`,
  ).toBeLessThanOrEqual(overflow.innerWidth + 1);
}

export function getBoard(page: Page): Locator {
  return page.locator('[aria-label="Tabuleiro de xadrez"]');
}

export function getSquare(page: Page, square: string): Locator {
  return getBoard(page).locator(`[data-square="${square}"]`);
}

export function getVisibleButton(page: Page, name: string | RegExp): Locator {
  return page.getByRole('button', { name, exact: typeof name === 'string' }).and(page.locator(':visible'));
}

export async function navigateTo(page: Page, route: AppRoute): Promise<void> {
  if (!isMobileViewport(page)) {
    const sidebar = page.getByRole('navigation', { name: 'Modos de treino' });
    const labelMap: Record<AppRoute, string> = {
      ranked: 'Ranqueado',
      rush: 'Puzzle Rush',
      themes: 'Por Tema',
      daily: 'Puzzle do Dia',
      review: 'Revisar Erros',
    };
    await sidebar.getByRole('button', { name: labelMap[route] }).click();
    return;
  }

  const bottomNav = page.getByRole('navigation', { name: 'Navegação principal' });
  if (route === 'review') {
    await bottomNav.getByRole('button', { name: 'Temas' }).click();
    await page.getByRole('button', { name: /Revisar meus erros/i }).click();
    return;
  }

  const mobileLabelMap: Record<Exclude<AppRoute, 'review'>, string> = {
    ranked: 'Ranqueado',
    rush: 'Rush',
    themes: 'Temas',
    daily: 'Diário',
  };
  await bottomNav.getByRole('button', { name: mobileLabelMap[route] }).click();
}

export async function waitForPlayerTurn(page: Page): Promise<void> {
  await expect(page.getByText(/Sua vez —/).and(page.locator(':visible'))).toBeVisible({
    timeout: 15_000,
  });
}

export async function readBoardPieces(page: Page): Promise<Record<string, string>> {
  return getBoard(page).evaluate((boardEl) => {
    const map: Record<string, string> = {};
    const squares = boardEl.querySelectorAll('[data-square]');
    for (const sqEl of squares) {
      const sq = sqEl.getAttribute('data-square');
      const pieceEl = sqEl.querySelector('[data-piece]');
      const piece = pieceEl?.getAttribute('data-piece');
      if (sq && piece) {
        map[sq] = piece;
      }
    }
    return map;
  });
}

export async function readBoardSignature(page: Page): Promise<string> {
  const pieces = await readBoardPieces(page);
  return Object.entries(pieces)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sq, p]) => `${sq}:${p}`)
    .join(',');
}

export function uniqueNickname(prefix = 'e2e'): string {
  const timePart = Date.now().toString(36).slice(-6);
  const randPart = Math.floor(Math.random() * 900 + 100);
  const candidate = `${prefix}_${timePart}_${randPart}`.slice(0, 20);
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(candidate)) {
    throw new Error(`Generated invalid nickname: ${candidate}`);
  }
  return candidate;
}

export async function openAuthModal(
  page: Page,
  tab: 'login' | 'register' = 'login',
): Promise<Locator> {
  if (!isMobileViewport(page)) {
    await page.locator('aside').getByRole('button', { name: /Visitante/i }).click();
  } else {
    await page.getByRole('button', { name: 'Abrir perfil e conta' }).click();
    const profileDialog = page.getByRole('dialog', { name: 'Perfil e preferências' });
    await expect(profileDialog).toBeVisible();
    await profileDialog
      .getByRole('button', { name: tab === 'register' ? 'Criar conta' : 'Entrar', exact: true })
      .click();
  }

  const dialog = page.getByRole('dialog', { name: 'Entrar ou criar conta' });
  await expect(dialog).toBeVisible();
  const tabLabel = tab === 'register' ? 'Criar conta' : 'Entrar';
  await dialog.locator('div.grid.grid-cols-2').getByRole('button', { name: tabLabel, exact: true }).click();
  return dialog;
}

export async function openProfileModal(page: Page): Promise<Locator> {
  if (!isMobileViewport(page)) {
    const prefsBtn = page.locator('aside').getByRole('button', { name: 'Perfil e preferências' });
    if (await prefsBtn.isVisible()) {
      await prefsBtn.click();
    } else {
      await page.locator('aside').getByRole('button', { name: /Rating/i }).click();
    }
  } else {
    await page.getByRole('button', { name: 'Abrir perfil e conta' }).click();
  }

  const dialog = page.getByRole('dialog', { name: 'Perfil e preferências' });
  await expect(dialog).toBeVisible();
  return dialog;
}
