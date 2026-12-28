import { CalendarDays, LayoutGrid, Trophy, Zap } from 'lucide-react';

export type AppRoute = 'ranked' | 'rush' | 'themes' | 'daily' | 'review';

export interface BottomNavProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  dueMistakesCount: number;
}

const ITEMS: Array<{
  route: AppRoute;
  label: string;
  icon: typeof Trophy;
}> = [
  { route: 'ranked', label: 'Ranqueado', icon: Trophy },
  { route: 'rush', label: 'Rush', icon: Zap },
  { route: 'themes', label: 'Temas', icon: LayoutGrid },
  { route: 'daily', label: 'Diário', icon: CalendarDays },
];

export function BottomNav({ activeRoute, onNavigate, dueMistakesCount }: BottomNavProps) {
  return (
    <nav
      aria-label="Navegação principal"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-subtle)] bg-deep/95 backdrop-blur-md lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="grid h-14 grid-cols-4">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive =
            activeRoute === item.route || (item.route === 'themes' && activeRoute === 'review');
          return (
            <button
              key={item.route}
              type="button"
              onClick={() => onNavigate(item.route)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                isActive ? 'text-accent' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              {isActive && (
                <span className="absolute top-0 h-[2px] w-10 rounded-full bg-accent" />
              )}
              <span className="relative">
                <Icon className="h-[19px] w-[19px]" strokeWidth={isActive ? 2.4 : 2} />
                {item.route === 'themes' && dueMistakesCount > 0 && (
                  <span
                    className="absolute -right-2.5 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white tabular-nums"
                    aria-label={`${dueMistakesCount} erros pendentes`}
                  >
                    {dueMistakesCount > 99 ? '99+' : dueMistakesCount}
                  </span>
                )}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
