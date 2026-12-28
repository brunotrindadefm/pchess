import { expect, test } from '@playwright/test';
import {
  assertNoUnexpectedErrors,
  attachErrorListeners,
  expectNoHorizontalOverflow,
  isMobileViewport,
  openAuthModal,
  openProfileModal,
  uniqueNickname,
} from './helpers';

test.describe('Authentication & session persistence (local PGlite API)', () => {
  test('hides demo credentials and supports register, reload persistence, logout, and login', async ({
    page,
  }) => {
    const errors = attachErrorListeners(page);
    const nickname = uniqueNickname('e2e');
    const password = 'testpass99';

    try {
      await page.goto('/');
      await expect(page.locator('[aria-label="Tabuleiro de xadrez"]')).toBeVisible();

      // Desktop guests can open ProfileModal directly from the sidebar and close it with Escape
      if (!isMobileViewport(page)) {
        const guestProfileDialog = await openProfileModal(page);
        await expect(guestProfileDialog.getByText('Perfil visitante local')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(guestProfileDialog).toBeHidden();
      }

      // Open Auth modal and assert ZERO demo credentials exist on screen
      const loginDialog = await openAuthModal(page, 'login');
      await expect(loginDialog.getByText(/bruno/i)).toHaveCount(0);
      await expect(loginDialog.getByText(/1234/)).toHaveCount(0);
      await expect(loginDialog.getByText(/Preencher demo/i)).toHaveCount(0);
      await expectNoHorizontalOverflow(page);

      // Switch to Criar conta and register a fresh account
      await loginDialog
        .locator('div.grid.grid-cols-2')
        .getByRole('button', { name: 'Criar conta', exact: true })
        .click();

      await loginDialog.getByLabel('Apelido').fill(nickname);
      await loginDialog.getByLabel('Senha ou PIN').fill(password);
      await loginDialog.getByRole('button', { name: /Avançado/i }).click();

      const registerResponsePromise = page.waitForResponse(
        (res) => res.url().includes('/api/auth/register') && res.request().method() === 'POST',
      );
      await loginDialog.locator('form button[type="submit"]').click();
      const registerResponse = await registerResponsePromise;
      expect(registerResponse.status()).toBe(201);

      await expect(loginDialog).toBeHidden();

      // Confirm authenticated nickname is reflected
      if (!isMobileViewport(page)) {
        await expect(page.locator('aside').getByText(nickname)).toBeVisible();
        await expect(page.locator('aside').getByText('Rating 1600')).toBeVisible();
      } else {
        const profileDialog = await openProfileModal(page);
        await expect(profileDialog.getByRole('heading', { name: nickname })).toBeVisible();
        await expect(profileDialog.getByText('Conta sincronizada')).toBeVisible();
        await profileDialog.getByRole('button', { name: 'Fechar' }).click();
        await expect(profileDialog).toBeHidden();
      }

      // Reload and confirm session persists from GET /api/auth/me
      const meResponsePromise = page.waitForResponse(
        (res) => res.url().includes('/api/auth/me') && res.request().method() === 'GET',
      );
      await page.reload();
      const meResponse = await meResponsePromise;
      expect(meResponse.status()).toBe(200);
      const meData = (await meResponse.json()) as {
        authenticated: boolean;
        user: { nickname: string } | null;
      };
      expect(meData.authenticated).toBe(true);
      expect(meData.user?.nickname).toBe(nickname);

      if (!isMobileViewport(page)) {
        await expect(page.locator('aside').getByText(nickname)).toBeVisible();
      } else {
        const profileDialog = await openProfileModal(page);
        await expect(profileDialog.getByRole('heading', { name: nickname })).toBeVisible();
        await profileDialog.getByRole('button', { name: 'Fechar' }).click();
      }

      // Log out from Profile modal
      const profileDialogForLogout = await openProfileModal(page);
      const logoutResponsePromise = page.waitForResponse(
        (res) => res.url().includes('/api/auth/logout') && res.request().method() === 'POST',
      );
      await profileDialogForLogout.getByRole('button', { name: 'Sair da conta' }).click();
      const logoutResponse = await logoutResponsePromise;
      expect(logoutResponse.status()).toBe(200);
      await expect(profileDialogForLogout).toBeHidden();

      // Confirm switched back to guest state
      if (!isMobileViewport(page)) {
        await expect(page.locator('aside').getByText('Visitante')).toBeVisible();
      } else {
        const guestProfile = await openProfileModal(page);
        await expect(guestProfile.getByText('Perfil visitante local')).toBeVisible();
        await guestProfile.getByRole('button', { name: 'Fechar' }).click();
      }

      // Log back in with the same nickname + password
      const reloginDialog = await openAuthModal(page, 'login');
      await reloginDialog.getByLabel('Apelido').fill(nickname);
      await reloginDialog.getByLabel('Senha ou PIN').fill(password);

      const loginResponsePromise = page.waitForResponse(
        (res) => res.url().includes('/api/auth/login') && res.request().method() === 'POST',
      );
      await reloginDialog.locator('form button[type="submit"]').click();
      const loginResponse = await loginResponsePromise;
      expect(loginResponse.status()).toBe(200);
      await expect(reloginDialog).toBeHidden();

      if (!isMobileViewport(page)) {
        await expect(page.locator('aside').getByText(nickname)).toBeVisible();
      } else {
        const restoredProfile = await openProfileModal(page);
        await expect(restoredProfile.getByRole('heading', { name: nickname })).toBeVisible();
        await expect(restoredProfile.getByText('Conta sincronizada')).toBeVisible();
      }

      assertNoUnexpectedErrors(errors);
    } finally {
      errors.dispose();
    }
  });
});
