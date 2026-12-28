import type { ReactNode } from 'react';
import {
  CalendarDays,
  CloudOff,
  LayoutGrid,
  RotateCcw,
  Trophy,
  User,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { BOARD_THEMES } from '@/core';
import type { BoardTheme, PlayerProfile, SyncStatus } from '@/types';
import { BrandLogo } from '../BrandLogo';
import { BottomNav, type AppRoute } from './BottomNav';

export interface AppShellProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  profile: PlayerProfile | null;
  isAuthenticated: boolean;
  syncStatus: SyncStatus;
  dueMistakesCount: number;
  headerMetric?: ReactNode;
  onOpenAuth: () => void;
  onOpenProfile: () => void;
  onSelectBoardTheme: (theme: BoardTheme) => void;
  onToggleSound: () => void;
  lockScroll?: boolean;
  children: ReactNode;
}

const SIDEBAR_ITEMS: Array<{
  route: AppRoute;
  label: string;
  icon: typeof Trophy;
}> = [
  { route: 'ranked', label: 'Ranqueado', icon: Trophy },
  { route: 'rush', label: 'Puzzle Rush', icon: Zap },
  { route: 'themes', label: 'Por Tema', icon: LayoutGrid },
  { route: 'daily', label: 'Puzzle do Dia', icon: CalendarDays },
  { route: 'review', label: 'Revisar Erros', icon: RotateCcw },
];

function syncDotColor(status: SyncStatus, isAuthenticated: boolean): { color: string; title: string } {
  if (!isAuthenticated) {
    return { color: '#9a968b', title: 'Visitante local' };
  }
  switch (status) {
    case 'synced':
      return { color: '#81b64c', title: 'Sincronizado na nuvem' };
    case 'syncing':
      return { color: '#e5a00d', title: 'Sincronizando...' };
    case 'offline':
      return { color: '#e5a00d', title: 'Offline — progresso salvo no aparelho' };
    case 'error':
      return { color: '#d9483b', title: 'Falha ao sincronizar' };
    default:
      return { color: '#81b64c', title: 'Conta conectada' };
  }
}

export function AppShell({
  activeRoute,
  onNavigate,
  profile,
  isAuthenticated,
  syncStatus,
  dueMistakesCount,
  headerMetric,
  onOpenAuth,
  onOpenProfile,
  onSelectBoardTheme,
  onToggleSound,
  lockScroll = true,
  children,
}: AppShellProps) {
  const dot = syncDotColor(syncStatus, isAuthenticated);
  const currentTheme = profile?.preferences.boardTheme ?? 'clube';
  const soundEnabled = profile?.preferences.soundEnabled ?? true;
  const initials = profile?.nickname ? profile.nickname.slice(0, 1).toUpperCase() : 'V';

  return (
    <div
      className={`flex w-full bg-canvas text-ink overflow-x-hidden ${
        lockScroll ? 'h-[100dvh] overflow-hidden' : 'min-h-[100dvh]'
      }`}
    >
      {/* Desktop Sidebar Rail (>= 1024px) */}
      <aside className="hidden w-[224px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-deep lg:flex">
        <div className="flex h-16 items-center px-4">
          <button
            type="button"
            onClick={() => onNavigate('ranked')}
            className="flex items-center rounded-[var(--radius-sm)] focus-visible:outline-accent"
          >
            <BrandLogo size={30} />
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-2.5 py-2" aria-label="Modos de treino">
          {SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeRoute === item.route;
            return (
              <button
                key={item.route}
                type="button"
                onClick={() => onNavigate(item.route)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-[42px] w-full items-center gap-3 rounded-[var(--radius-sm)] px-3 text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-accent/15 text-accent'
                    : 'text-ink-secondary hover:bg-surface hover:text-ink'
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                <span className="truncate">{item.label}</span>
                {item.route === 'review' && dueMistakesCount > 0 && (
                  <span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-danger px-1.5 text-[11px] font-bold text-white tabular-nums">
                    {dueMistakesCount > 99 ? '99+' : dueMistakesCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[var(--border-subtle)] p-3 space-y-3">
          {/* Board Theme Swatches */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-ink-muted">
              <span>Tabuleiro</span>
              <button
                type="button"
                onClick={onToggleSound}
                aria-label={soundEnabled ? 'Desativar som' : 'Ativar som'}
                className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-ink-secondary hover:bg-surface hover:text-ink"
              >
                {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {BOARD_THEMES.map((swatch) => {
                const active = currentTheme === swatch.id;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => onSelectBoardTheme(swatch.id)}
                    title={swatch.label}
                    aria-label={`Tema ${swatch.label}`}
                    aria-pressed={active}
                    className={`flex h-7 overflow-hidden rounded-[6px] border transition-all ${
                      active ? 'border-accent ring-1 ring-accent' : 'border-[var(--border-subtle)] opacity-80 hover:opacity-100'
                    }`}
                  >
                    <span className="h-full w-1/2" style={{ backgroundColor: swatch.light }} />
                    <span className="h-full w-1/2" style={{ backgroundColor: swatch.dark }} />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Account / Profile Card */}
          <button
            type="button"
            onClick={onOpenProfile}
            className="flex w-full items-center gap-2.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-surface px-2.5 py-2 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-elevated"
          >
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white"
              style={{ backgroundColor: profile?.avatarColor ?? '#81b64c' }}
            >
              {initials}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-bold text-ink">
                  {profile?.nickname ?? 'Visitante'}
                </span>
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: dot.color }}
                  title={dot.title}
                />
              </div>
              <span className="block truncate text-[11px] font-medium text-ink-secondary tabular-nums">
                {profile ? `Rating ${Math.round(profile.glicko.rating)}` : 'Carregando...'}
              </span>
            </div>
          </button>
          {isAuthenticated ? (
            <button
              type="button"
              onClick={onOpenProfile}
              className="w-full rounded-[var(--radius-sm)] py-1 text-center text-[11px] font-medium text-ink-muted hover:text-ink-secondary"
            >
              Perfil e preferências
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="w-full rounded-[var(--radius-sm)] border border-accent/35 bg-accent/10 py-1.5 text-center text-xs font-bold text-accent transition-colors hover:bg-accent/20"
            >
              Entrar / Criar conta
            </button>
          )}
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Mobile / Tablet Header (48px) */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-deep px-3 lg:hidden">
          <button
            type="button"
            onClick={() => onNavigate('ranked')}
            className="flex min-h-[40px] items-center"
            aria-label="Início pchess"
          >
            <BrandLogo size={24} />
          </button>

          <div className="flex items-center gap-2">
            {headerMetric}

            {dueMistakesCount > 0 && activeRoute !== 'review' && (
              <button
                type="button"
                onClick={() => onNavigate('review')}
                className="flex h-7 items-center gap-1 rounded-full bg-danger/15 px-2 text-xs font-bold text-danger tabular-nums hover:bg-danger/25"
                title="Revisar erros pendentes"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{dueMistakesCount}</span>
              </button>
            )}

            {syncStatus === 'offline' && (
              <span className="text-warn" title="Modo offline">
                <CloudOff className="h-3.5 w-3.5" />
              </span>
            )}

            <button
              type="button"
              onClick={onOpenProfile}
              aria-label="Abrir perfil e conta"
              className="relative flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-surface text-xs font-extrabold text-white"
              style={isAuthenticated ? { backgroundColor: profile?.avatarColor ?? '#81b64c' } : undefined}
            >
              {isAuthenticated ? initials : <User className="h-4 w-4 text-ink-secondary" />}
              <span
                className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-deep"
                style={{ backgroundColor: dot.color }}
                title={dot.title}
              />
            </button>
          </div>
        </header>

        {/* Page Content */}
        <main
          className={`flex-1 min-h-0 ${
            lockScroll ? 'overflow-hidden' : 'overflow-y-auto'
          } pb-[calc(56px+env(safe-area-inset-bottom))] lg:pb-0`}
        >
          {children}
        </main>
      </div>

      {/* Mobile Fixed BottomNav */}
      <BottomNav
        activeRoute={activeRoute}
        onNavigate={onNavigate}
        dueMistakesCount={dueMistakesCount}
      />
    </div>
  );
}
