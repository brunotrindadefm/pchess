import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, LayoutGrid, RotateCcw, Search } from 'lucide-react';
import {
  hydratePuzzle,
  pickNextFromBucket,
  sliceThemeByRating,
  THEME_CATALOG,
  THEME_CATEGORIES,
} from '@/core';
import { loadThemeShard } from '@/storage';
import { usePuzzleSession } from '@/hooks/usePuzzleSession';
import type { ProfileController } from '@/hooks/useProfile';
import type { DatasetManifest, PlayerProfile, ThemeCatalogEntry, ThemeCategoryId } from '@/types';
import { PuzzleWorkspace } from '../shared/PuzzleWorkspace';

export interface ThemesViewProps {
  manifest: DatasetManifest;
  profile: PlayerProfile;
  profileCtrl: ProfileController;
  dueMistakesCount: number;
  onOpenReview: () => void;
  onNotifyActivity: (delta?: number) => void;
}

type RatingFilter = 'all' | 'beginner' | 'intermediate' | 'advanced';

const RATING_RANGES: Record<RatingFilter, { label: string; min: number; max: number }> = {
  all: { label: 'Todos', min: 0, max: 4000 },
  beginner: { label: 'Iniciante <1000', min: 0, max: 999 },
  intermediate: { label: 'Intermediário 1000–1600', min: 1000, max: 1600 },
  advanced: { label: 'Avançado 1600+', min: 1601, max: 4000 },
};

export function ThemesView({
  manifest,
  profile,
  profileCtrl,
  dueMistakesCount,
  onOpenReview,
  onNotifyActivity,
}: ThemesViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<'all' | ThemeCategoryId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');
  const [activeTheme, setActiveTheme] = useState<ThemeCatalogEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [themeCount, setThemeCount] = useState<number>(0);

  const loadSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
    };
  }, []);

  const sessionCtrl = usePuzzleSession('theme', {
    onSolved: (puzzle, info) => {
      if (info.clean) {
        void profileCtrl.recordSeen(puzzle.id, 'solved');
        onNotifyActivity(1);
      }
    },
    onFirstError: (puzzle) => {
      void profileCtrl.recordSeen(puzzle.id, 'failed');
      onNotifyActivity(1);
    },
  });

  const filteredThemes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return THEME_CATALOG.filter((entry) => {
      if (selectedCategory !== 'all' && entry.category !== selectedCategory) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        entry.namePt.toLowerCase().includes(q) ||
        entry.descriptionPt.toLowerCase().includes(q) ||
        entry.slug.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, selectedCategory]);

  const loadThemePuzzle = useCallback(
    async (entry: ThemeCatalogEntry, filter: RatingFilter) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setLoadError(null);
      try {
        const shard = await loadThemeShard(entry.slug, manifest.version);
        if (!mountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        const range = RATING_RANGES[filter];
        const sliced = sliceThemeByRating(shard.rows, range.min, range.max);
        setThemeCount(sliced.length);

        if (sliced.length === 0) {
          throw new Error(`Nenhum puzzle de "${entry.namePt}" nesta faixa de rating.`);
        }

        const activeProfile = profileCtrl.profileRef.current ?? profile;
        const themeKey = filter === 'all' ? entry.slug : `${entry.slug}:${filter}`;
        const startCursor = activeProfile.themeCursors[themeKey] ?? 0;
        const shardKey = `theme:${entry.slug}:${filter}`;
        let picked = pickNextFromBucket(
          sliced,
          activeProfile.seed,
          shardKey,
          startCursor,
          profileCtrl.seenSetRef.current,
        );
        let wrapped = false;

        if (!picked) {
          wrapped = true;
          const wrapCursor = startCursor % sliced.length;
          picked = pickNextFromBucket(sliced, activeProfile.seed, shardKey, wrapCursor, new Set());
        }

        if (!picked) {
          throw new Error('Não foi possível selecionar um puzzle.');
        }

        const nextCursor = wrapped ? picked.nextCursor % sliced.length : picked.nextCursor;
        const puzzle = hydratePuzzle(picked.row, manifest.themes);

        await profileCtrl.updateProfile((p) => ({
          ...p,
          themeCursors: {
            ...p.themeCursors,
            [themeKey]: nextCursor,
          },
        }));
        onNotifyActivity(0);

        if (!mountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        sessionCtrl.loadPuzzle(puzzle);
        setLoading(false);
      } catch (err) {
        if (!mountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        setLoadError(
          err instanceof Error
            ? err.message
            : `Não foi possível carregar o tema ${entry.namePt}.`,
        );
        setLoading(false);
      }
    },
    [manifest.themes, manifest.version, onNotifyActivity, profile, profileCtrl, sessionCtrl],
  );

  const openTheme = (entry: ThemeCatalogEntry) => {
    setActiveTheme(entry);
    void loadThemePuzzle(entry, ratingFilter);
  };

  const closeTheme = () => {
    loadSeqRef.current += 1;
    setActiveTheme(null);
  };

  if (activeTheme) {
    const panelHeader = (
      <div className="space-y-3">
        <button
          type="button"
          onClick={closeTheme}
          className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 text-xs font-semibold text-ink-secondary hover:bg-deep hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Voltar aos temas</span>
        </button>

        <div>
          <h1 className="text-lg font-extrabold text-ink">{activeTheme.namePt}</h1>
          <p className="mt-0.5 text-xs text-ink-secondary">{activeTheme.descriptionPt}</p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(RATING_RANGES) as RatingFilter[]).map((key) => {
            const active = ratingFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setRatingFilter(key);
                  void loadThemePuzzle(activeTheme, key);
                }}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? 'bg-accent text-[#171614]'
                    : 'bg-deep text-ink-secondary hover:text-ink'
                }`}
              >
                {RATING_RANGES[key].label}
              </button>
            );
          })}
        </div>

        <div className="text-[11px] text-ink-muted tabular-nums">
          Treino livre (não altera rating ranqueado) • {themeCount} puzzles na faixa
        </div>
      </div>
    );

    const mobileSubHeader = (
      <div className="flex items-center justify-between gap-2 px-1 pb-0.5">
        <button
          type="button"
          onClick={closeTheme}
          className="flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-1 text-xs font-semibold text-ink-secondary hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span className="max-w-[170px] truncate">{activeTheme.namePt}</span>
        </button>
        <span className="text-[11px] text-ink-muted tabular-nums">
          {RATING_RANGES[ratingFilter].label}
        </span>
      </div>
    );

    return (
      <div className="h-[calc(100dvh-48px-56px-env(safe-area-inset-bottom))] overflow-hidden lg:h-[100dvh]">
        <PuzzleWorkspace
          session={sessionCtrl.session}
          boardTheme={profile.preferences.boardTheme}
          showCoordinates={profile.preferences.showCoordinates}
          hintSquare={sessionCtrl.hintSquare}
          hintArrow={sessionCtrl.hintArrow}
          pendingPromotion={sessionCtrl.pendingPromotion}
          onMoveAttempt={(from, to) => sessionCtrl.attemptMove(from, to)}
          onSubmitPromotion={sessionCtrl.submitPromotion}
          onCancelPromotion={sessionCtrl.cancelPromotion}
          onHint={sessionCtrl.handleHint}
          onRetry={sessionCtrl.handleRetry}
          onRevealSolution={sessionCtrl.handleRevealSolution}
          onNext={() => void loadThemePuzzle(activeTheme, ratingFilter)}
          onStepBack={sessionCtrl.handleStepBack}
          onStepForward={sessionCtrl.handleStepForward}
          loading={loading}
          loadError={loadError}
          onRetryLoad={() => void loadThemePuzzle(activeTheme, ratingFilter)}
          panelHeader={panelHeader}
          mobileSubHeader={mobileSubHeader}
        />
      </div>
    );
  }

  return (
    <div className="w-full px-3 py-4 pb-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <LayoutGrid className="h-5 w-5 text-accent" />
            <h1 className="text-xl font-extrabold text-ink">Treino por tema</h1>
          </div>
          <p className="text-sm text-ink-secondary">
            73 motivos táticos sem alterar seu rating ranqueado.
          </p>
        </div>

        {/* Top card: Review Mistakes */}
        <button
          type="button"
          onClick={onOpenReview}
          className="flex w-full items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-danger/35 bg-danger/10 p-4 text-left transition-colors hover:bg-danger/15"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-danger/20 text-danger">
              <RotateCcw className="h-5 w-5" />
            </span>
            <div>
              <div className="text-sm font-extrabold text-ink">
                Revisar meus erros ({dueMistakesCount}{' '}
                {dueMistakesCount === 1 ? 'pendente' : 'pendentes'})
              </div>
              <div className="text-xs text-ink-secondary">
                Pratique com repetição espaçada (Leitner) os puzzles que você errou.
              </div>
            </div>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-ink-secondary" />
        </button>

        {/* Search & Rating Filter */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar tema (ex: garfo, mate, final)..."
              className="w-full min-h-[42px] rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-surface pl-9 pr-3 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
          </div>

          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {(Object.keys(RATING_RANGES) as RatingFilter[]).map((key) => {
              const active = ratingFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRatingFilter(key)}
                  className={`shrink-0 min-h-[38px] rounded-[var(--radius-sm)] px-3 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-accent text-[#171614]'
                      : 'border border-[var(--border-subtle)] bg-surface text-ink-secondary hover:text-ink'
                  }`}
                >
                  {RATING_RANGES[key].label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Category Pills */}
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
              selectedCategory === 'all'
                ? 'bg-elevated text-ink ring-1 ring-accent'
                : 'bg-surface text-ink-secondary hover:text-ink'
            }`}
          >
            Todos ({THEME_CATALOG.length})
          </button>
          {THEME_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
                selectedCategory === cat.id
                  ? 'bg-elevated text-ink ring-1 ring-accent'
                  : 'bg-surface text-ink-secondary hover:text-ink'
              }`}
            >
              {cat.namePt}
            </button>
          ))}
        </div>

        {/* Theme Grid */}
        {filteredThemes.length === 0 ? (
          <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-surface p-8 text-center text-sm text-ink-secondary">
            Nenhum tema encontrado para "{searchQuery}".
          </div>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredThemes.map((entry) => {
              const meta = manifest.themeShards[entry.slug];
              return (
                <button
                  key={entry.slug}
                  type="button"
                  onClick={() => openTheme(entry)}
                  className="flex flex-col items-start justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-surface p-3.5 text-left transition-colors hover:border-accent hover:bg-elevated"
                >
                  <div className="w-full">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-ink">{entry.namePt}</span>
                      {meta && (
                        <span className="rounded-full bg-deep px-2 py-0.5 text-[11px] font-mono text-ink-muted tabular-nums">
                          {meta.count}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-ink-secondary">
                      {entry.descriptionPt}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
