import { useEffect } from 'react';
import type { ThemeMode } from '../../shared/types';
import { type ResolvedTheme, resolveThemeMode } from './themeModeUtils';

export type { ResolvedTheme };
export { resolveThemeMode };

/**
 * Locks `:root[data-theme]` to `'dark'` for dark-only rendering.
 */
export function useThemeMode(_themeMode?: ThemeMode): ResolvedTheme {
  void _themeMode;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = 'dark';
    }
  }, []);

  return 'dark';
}
