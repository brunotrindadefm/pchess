import type { BoardTheme } from '@/types';

export interface BoardThemeDefinition {
  id: BoardTheme;
  label: string;
  light: string;
  dark: string;
  hlLight: string;
  hlDark: string;
}

export const BOARD_THEMES: readonly BoardThemeDefinition[] = [
  {
    id: 'clube',
    label: 'Clube Verde',
    light: '#ebecd0',
    dark: '#739552',
    hlLight: '#f5f682',
    hlDark: '#baca44',
  },
  {
    id: 'nogueira',
    label: 'Nogueira',
    light: '#ecd8b8',
    dark: '#a97a54',
    hlLight: '#f3d26b',
    hlDark: '#c9993a',
  },
  {
    id: 'ardosia',
    label: 'Ardósia',
    light: '#dee3e6',
    dark: '#7e96a3',
    hlLight: '#b9d98b',
    hlDark: '#7ea862',
  },
] as const;

export const BOARD_PALETTES: Record<BoardTheme, BoardThemeDefinition> = {
  clube: BOARD_THEMES[0],
  nogueira: BOARD_THEMES[1],
  ardosia: BOARD_THEMES[2],
};
