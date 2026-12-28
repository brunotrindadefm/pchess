import rawCatalog from '../../scripts/etl/themes-catalog.json';
import type { ThemeCatalogEntry, ThemeCategoryId } from '@/types';

export interface ThemeCategoryMeta {
  id: ThemeCategoryId;
  namePt: string;
}

function normalizeCategoryId(raw: string): ThemeCategoryId {
  return (raw === 'specials' ? 'special' : raw) as ThemeCategoryId;
}

export const THEME_CATEGORIES: readonly ThemeCategoryMeta[] = rawCatalog.categories.map((cat) => ({
  id: normalizeCategoryId(cat.id),
  namePt: cat.labelPt,
}));

const CATEGORY_ORDER = new Map<ThemeCategoryId, number>(
  THEME_CATEGORIES.map((cat, idx) => [cat.id, idx]),
);

/**
 * Complete catalog of all 73 official Lichess puzzle themes derived directly from
 * `scripts/etl/themes-catalog.json` and grouped into the 7 PT-BR categories.
 */
export const THEME_CATALOG: readonly ThemeCatalogEntry[] = rawCatalog.themes
  .map((entry) => ({
    slug: entry.slug,
    category: normalizeCategoryId(entry.category),
    namePt: entry.labelPt,
    descriptionPt: entry.descriptionPt,
  }))
  .sort((a, b) => {
    const catDiff = (CATEGORY_ORDER.get(a.category) ?? 99) - (CATEGORY_ORDER.get(b.category) ?? 99);
    if (catDiff !== 0) {
      return catDiff;
    }
    return a.slug.localeCompare(b.slug);
  });

const THEME_BY_SLUG = new Map<string, ThemeCatalogEntry>(
  THEME_CATALOG.map((entry) => [entry.slug, entry]),
);

/**
 * Returns the Brazilian Portuguese display label for a Lichess theme slug.
 */
export function getThemeLabelPt(slug: string): string {
  return THEME_BY_SLUG.get(slug)?.namePt ?? slug;
}

/**
 * Groups all 73 official themes into the 7 PT-BR categories.
 */
export function getThemesByCategory(): Record<ThemeCategoryId, ThemeCatalogEntry[]> {
  const grouped: Record<ThemeCategoryId, ThemeCatalogEntry[]> = {
    tactics: [],
    mates: [],
    phases: [],
    endgames: [],
    goals: [],
    special: [],
    lengthOrigin: [],
  };

  for (const entry of THEME_CATALOG) {
    grouped[entry.category].push(entry);
  }

  return grouped;
}
