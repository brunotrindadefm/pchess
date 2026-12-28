import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, X } from 'lucide-react';
import {
  NICKNAME_PATTERN,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type InitialRatingOption,
} from '@/types';
import { formatAuthErrorPt } from '@/hooks/useAuth';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { BrandLogo } from '../BrandLogo';

export interface AuthModalProps {
  initialTab?: 'login' | 'register';
  isGuest: boolean;
  guestSolvedCount: number;
  onLogin: (params: { nickname: string; password: string; rememberMe: boolean }) => Promise<void>;
  onRegister: (params: {
    nickname: string;
    password: string;
    initialRating: InitialRatingOption;
    rememberMe: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

const RATING_OPTIONS: Array<{ value: InitialRatingOption; label: string; desc: string }> = [
  { value: 800, label: 'Iniciante', desc: '800' },
  { value: 1200, label: 'Intermediário', desc: '1200' },
  { value: 1600, label: 'Avançado', desc: '1600' },
];

export function AuthModal({
  initialTab = 'login',
  isGuest,
  guestSolvedCount,
  onLogin,
  onRegister,
  onClose,
}: AuthModalProps) {
  const [tab, setTab] = useState<'login' | 'register'>(initialTab);
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [initialRating, setInitialRating] = useState<InitialRatingOption>(1200);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useDialogA11y(onClose);

  const trimmedNickname = nickname.trim();
  const isNicknameValid = NICKNAME_PATTERN.test(trimmedNickname);
  const isPasswordValid =
    password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH;

  const canSubmit =
    !submitting &&
    (tab === 'login' ? trimmedNickname.length > 0 && password.length > 0 : isNicknameValid && isPasswordValid);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) {
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (tab === 'login') {
        await onLogin({ nickname: trimmedNickname, password, rememberMe });
      } else {
        await onRegister({
          nickname: trimmedNickname,
          password,
          initialRating,
          rememberMe,
        });
      }
      onClose();
    } catch (err) {
      setError(formatAuthErrorPt(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Entrar ou criar conta"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md rounded-t-[20px] border border-[var(--border-strong)] bg-surface p-5 shadow-2xl focus:outline-none sm:rounded-[var(--radius-lg)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <BrandLogo size={26} />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] text-ink-secondary hover:bg-elevated hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-4 grid grid-cols-2 rounded-[var(--radius-md)] bg-deep p-1">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setError(null);
            }}
            className={`min-h-[38px] rounded-[var(--radius-sm)] text-sm font-bold transition-colors ${
              tab === 'login' ? 'bg-elevated text-ink' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Entrar
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setError(null);
            }}
            className={`min-h-[38px] rounded-[var(--radius-sm)] text-sm font-bold transition-colors ${
              tab === 'register' ? 'bg-elevated text-ink' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Criar conta
          </button>
        </div>

        {tab === 'register' && isGuest && guestSolvedCount > 0 && (
          <div className="mb-4 rounded-[var(--radius-sm)] border border-accent/30 bg-accent/10 px-3 py-2 text-xs text-ink">
            Seu progresso atual ({guestSolvedCount}{' '}
            {guestSolvedCount === 1 ? 'puzzle resolvido' : 'puzzles resolvidos'}) será migrado para a nova conta.
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          <div>
            <label htmlFor="auth-nickname" className="mb-1 block text-xs font-semibold text-ink-secondary">
              Apelido
            </label>
            <input
              id="auth-nickname"
              type="text"
              autoComplete="username"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="ex: jogador_br"
              className="w-full min-h-[44px] rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep px-3 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
            {tab === 'register' && trimmedNickname.length > 0 && !isNicknameValid && (
              <p className="mt-1 text-xs text-danger">
                Use de 3 a 20 caracteres: letras, números ou sublinhado (_).
              </p>
            )}
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1 block text-xs font-semibold text-ink-secondary">
              Senha ou PIN
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 4 caracteres"
                className="w-full min-h-[44px] rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-deep pl-3 pr-11 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-[var(--radius-sm)] text-ink-secondary hover:text-ink"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {tab === 'register' && password.length > 0 && !isPasswordValid && (
              <p className="mt-1 text-xs text-danger">
                A senha ou PIN deve ter entre {PASSWORD_MIN_LENGTH} e {PASSWORD_MAX_LENGTH} caracteres.
              </p>
            )}
          </div>

          {tab === 'register' && (
            <div>
              <span className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                Nível inicial
              </span>
              <div className="grid grid-cols-3 gap-2">
                {RATING_OPTIONS.map((opt) => {
                  const selected = initialRating === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setInitialRating(opt.value)}
                      aria-pressed={selected}
                      className={`flex min-h-[52px] flex-col items-center justify-center rounded-[var(--radius-sm)] border px-2 py-1.5 text-center transition-colors ${
                        selected
                          ? 'border-accent bg-accent/15 text-ink'
                          : 'border-[var(--border-subtle)] bg-deep text-ink-secondary hover:text-ink'
                      }`}
                    >
                      <span className="text-xs font-bold">{opt.label}</span>
                      <span className="text-[11px] font-mono text-ink-muted tabular-nums">
                        {opt.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-secondary select-none">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="h-4 w-4 rounded accent-[#81b64c]"
            />
            <span>Manter conectado neste aparelho</span>
          </label>

          {error && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-danger/40 bg-danger/15 px-3 py-2 text-xs font-medium text-ink"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-accent px-4 text-sm font-bold text-[#171614] transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{tab === 'login' ? 'Entrar' : 'Criar conta'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[40px] w-full items-center justify-center rounded-[var(--radius-sm)] text-xs font-semibold text-ink-secondary hover:bg-elevated hover:text-ink"
          >
            Continuar como visitante
          </button>
        </form>
      </div>
    </div>
  );
}
