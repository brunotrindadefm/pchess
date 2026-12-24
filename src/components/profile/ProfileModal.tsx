import { useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  Download,
  Loader2,
  LogOut,
  RefreshCw,
  UserPlus,
  X,
} from 'lucide-react';
import type { BoardTheme, PlayerPreferences, PlayerProfile, SyncStatus } from '@/types';

export interface ProfileModalProps {
  profile: PlayerProfile;
  isAuthenticated: boolean;
  syncStatus: SyncStatus;
  canInstallPwa: boolean;
  onInstallPwa: () => Promise<boolean>;
  onSyncNow: () => Promise<void>;
  onUpdatePreferences: (patch: Partial<PlayerPreferences>) => Promise<void>;
  onOpenAuth: (tab: 'login' | 'register') => void;
  onLogout: () => Promise<void>;
  onClose: () => void;
}

const BOARD_THEMES: Array<{ id: BoardTheme; label: string; light: string; dark: string }> = [
  { id: 'clube', label: 'Clube Verde', light: '#ebecd0', dark: '#739552' },
  { id: 'nogueira', label: 'Nogueira', light: '#ecd8b8', dark: '#a97a54' },
  { id: 'ardosia', label: 'Ardósia', light: '#dee3e6', dark: '#7e96a3' },
];

function syncLabel(status: SyncStatus): string {
  switch (status) {
    case 'synced':
      return 'Sincronizado';
    case 'syncing':
      return 'Sincronizando...';
    case 'offline':
      return 'Offline (salvo localmente)';
    case 'error':
      return 'Erro ao sincronizar';
    default:
      return 'Pronto para sincronizar';
  }
}

export function ProfileModal({
  profile,
  isAuthenticated,
  syncStatus,
  canInstallPwa,
  onInstallPwa,
  onSyncNow,
  onUpdatePreferences,
  onOpenAuth,
  onLogout,
  onClose,
}: ProfileModalProps) {
  const [syncingManual, setSyncingManual] = useState(false);

  const handleSync = async () => {
    setSyncingManual(true);
    try {
      await onSyncNow();
    } finally {
      setSyncingManual(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Perfil e preferências"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-[20px] border border-[var(--border-strong)] bg-surface p-5 shadow-2xl sm:rounded-[var(--radius-lg)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span
              className="flex h-11 w-11 items-center justify-center rounded-full text-base font-extrabold text-white"
              style={{ backgroundColor: profile.avatarColor }}
            >
              {profile.nickname.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <h2 className="text-base font-bold leading-tight text-ink">{profile.nickname}</h2>
              <p className="text-xs text-ink-secondary">
                {isAuthenticated ? 'Conta sincronizada' : 'Perfil visitante local'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] text-ink-secondary hover:bg-elevated hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Key Stats */}
        <div className="mb-4 grid grid-cols-3 gap-2">
          <div className="rounded-[var(--radius-sm)] bg-deep p-2.5 text-center">
            <div className="text-lg font-extrabold text-accent tabular-nums">
              {Math.round(profile.glicko.rating)}
            </div>
            <div className="text-[11px] text-ink-muted">Rating</div>
          </div>
          <div className="rounded-[var(--radius-sm)] bg-deep p-2.5 text-center">
            <div className="text-lg font-extrabold text-ink tabular-nums">
              {profile.streak}
            </div>
            <div className="text-[11px] text-ink-muted">Sequência</div>
          </div>
          <div className="rounded-[var(--radius-sm)] bg-deep p-2.5 text-center">
            <div className="text-lg font-extrabold text-ink tabular-nums">
              {profile.totalSolved}
            </div>
            <div className="text-[11px] text-ink-muted">Resolvidos</div>
          </div>
        </div>

        {/* Rush Records */}
        <div className="mb-4 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep/70 p-3">
          <div className="mb-2 text-xs font-semibold text-ink-secondary">Recordes no Rush</div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <div className="text-sm font-bold text-ink tabular-nums">{profile.rushRecords['3m']}</div>
              <div className="text-[11px] text-ink-muted">3 min</div>
            </div>
            <div>
              <div className="text-sm font-bold text-ink tabular-nums">{profile.rushRecords['5m']}</div>
              <div className="text-[11px] text-ink-muted">5 min</div>
            </div>
            <div>
              <div className="text-sm font-bold text-ink tabular-nums">{profile.rushRecords.survival}</div>
              <div className="text-[11px] text-ink-muted">Sobrevivência</div>
            </div>
          </div>
        </div>

        {/* Sync Status / Guest CTA */}
        {isAuthenticated ? (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-xs text-ink-secondary">
              {syncStatus === 'offline' ? (
                <CloudOff className="h-4 w-4 shrink-0 text-warn" />
              ) : (
                <Cloud className={`h-4 w-4 shrink-0 ${syncStatus === 'error' ? 'text-danger' : 'text-accent'}`} />
              )}
              <span className="truncate">{syncLabel(syncStatus)}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncingManual || syncStatus === 'syncing' || syncStatus === 'offline'}
              className="flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] bg-elevated px-2.5 text-xs font-semibold text-ink hover:bg-accent/20 disabled:opacity-45"
            >
              {syncingManual || syncStatus === 'syncing' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Sincronizar agora</span>
            </button>
          </div>
        ) : (
          <div className="mb-4 rounded-[var(--radius-md)] border border-accent/30 bg-accent/10 p-3">
            <p className="mb-2.5 text-xs text-ink">
              Crie uma conta para sincronizar seu rating, sequência e erros entre celular e PC.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuth('register');
                }}
                className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] bg-accent px-3 text-xs font-bold text-[#171614]"
              >
                <UserPlus className="h-4 w-4" />
                <span>Criar conta</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuth('login');
                }}
                className="flex min-h-[40px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-surface px-3 text-xs font-semibold text-ink hover:bg-elevated"
              >
                Entrar
              </button>
            </div>
          </div>
        )}

        {/* Board Theme Selector */}
        <div className="mb-4">
          <div className="mb-2 text-xs font-semibold text-ink-secondary">Tema do tabuleiro</div>
          <div className="grid grid-cols-3 gap-2">
            {BOARD_THEMES.map((theme) => {
              const active = profile.preferences.boardTheme === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => void onUpdatePreferences({ boardTheme: theme.id })}
                  aria-pressed={active}
                  className={`flex flex-col items-center gap-1.5 rounded-[var(--radius-sm)] border p-2 transition-colors ${
                    active
                      ? 'border-accent bg-accent/10'
                      : 'border-[var(--border-subtle)] bg-deep hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex h-7 w-full overflow-hidden rounded-[4px]">
                    <span className="h-full w-1/2" style={{ backgroundColor: theme.light }} />
                    <span className="h-full w-1/2" style={{ backgroundColor: theme.dark }} />
                  </div>
                  <span className="flex items-center gap-1 text-[11px] font-semibold text-ink">
                    {active && <Check className="h-3 w-3 text-accent" />}
                    {theme.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Preferences Toggles */}
        <div className="mb-4 space-y-2">
          <ToggleRow
            label="Auto-avanço"
            description="Passa para o próximo puzzle ao acertar de primeira"
            checked={profile.preferences.autoAdvance}
            onChange={(autoAdvance) => void onUpdatePreferences({ autoAdvance })}
          />
          <ToggleRow
            label="Som"
            description="Efeitos sonoros de lance, acerto e erro"
            checked={profile.preferences.soundEnabled}
            onChange={(soundEnabled) => void onUpdatePreferences({ soundEnabled })}
          />
          <ToggleRow
            label="Coordenadas"
            description="Exibe letras e números nas bordas do tabuleiro"
            checked={profile.preferences.showCoordinates}
            onChange={(showCoordinates) => void onUpdatePreferences({ showCoordinates })}
          />
        </div>

        {/* PWA Install & Logout */}
        <div className="space-y-2">
          {canInstallPwa && (
            <button
              type="button"
              onClick={() => void onInstallPwa()}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-accent/40 bg-accent/15 text-sm font-bold text-accent hover:bg-accent/20"
            >
              <Download className="h-4 w-4" />
              <span>Instalar app no aparelho</span>
            </button>
          )}

          {isAuthenticated && (
            <button
              type="button"
              onClick={() => {
                void onLogout();
                onClose();
              }}
              className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep text-xs font-semibold text-ink-secondary hover:border-danger/50 hover:text-danger"
            >
              <LogOut className="h-4 w-4" />
              <span>Sair da conta</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 py-2.5 text-left hover:border-[var(--border-strong)]"
    >
      <div className="min-w-0">
        <div className="text-sm font-semibold text-ink">{label}</div>
        <div className="text-[11px] text-ink-muted">{description}</div>
      </div>
      <span
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-accent' : 'bg-elevated'
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-[22px]' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  );
}
