import type { ThemeMode } from '../../shared/types';

export type ResolvedTheme = 'dark';

/**
 * Normalizes a space-delimited class string or iterable of class tokens
 * into a trimmed list of non-empty CSS class names.
 */
export function normalizeBodyClasses(
  bodyClasses: Iterable<string> | string,
): string[] {
  const rawTokens =
    typeof bodyClasses === 'string'
      ? bodyClasses.split(/\s+/)
      : Array.from(bodyClasses);

  return rawTokens.map((token) => token.trim()).filter((token) => token.length > 0);
}

/**
 * Resolves the effective color theme. AIStatus for Antigravity renders exclusively
 * in dark mode, so this always returns `'dark'` regardless of configured
 * theme mode or VS Code body classes.
 */
export function resolveThemeMode(
  _themeMode: ThemeMode,
  _bodyClasses: Iterable<string> | string,
): ResolvedTheme {
  void _themeMode;
  void _bodyClasses;
  return 'dark';
}
