import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseCssDeclarations(blockBody: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  const cleaned = stripCssComments(blockBody);
  for (const statement of cleaned.split(';')) {
    const trimmed = statement.trim();
    if (!trimmed) {
      continue;
    }
    const colonIndex = trimmed.indexOf(':');
    if (colonIndex === -1) {
      continue;
    }
    const prop = trimmed.slice(0, colonIndex).trim();
    const value = trimmed.slice(colonIndex + 1).trim();
    declarations[prop] = value;
  }
  return declarations;
}

function normalizeColorValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('#')) {
    return trimmed.toUpperCase();
  }
  return trimmed.replace(/\s+/g, ' ').toLowerCase();
}

function extractDesignColors(
  designMarkdown: string,
  sourcePath: string,
): {
  dark: Record<string, string>;
  semantic: Record<string, string>;
} {
  const yamlMatch = designMarkdown.match(/```yaml\r?\n(colors:\r?\n[\s\S]*?)```/);
  if (!yamlMatch) {
    throw new Error(`Could not find colors YAML block in ${sourcePath}`);
  }

  const dark: Record<string, string> = {};
  const semantic: Record<string, string> = {};
  let currentSection: 'dark' | 'semantic' | null = null;

  for (const rawLine of yamlMatch[1].split(/\r?\n/)) {
    const sectionMatch = rawLine.match(/^\s{2}(dark|semantic):\s*$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1] as 'dark' | 'semantic';
      continue;
    }

    const tokenMatch = rawLine.match(/^\s{4}([a-z0-9-]+):\s*["']([^"']+)["']\s*$/);
    if (tokenMatch && currentSection !== null) {
      const [, tokenName, value] = tokenMatch;
      const target = currentSection === 'dark' ? dark : semantic;
      target[tokenName] = normalizeColorValue(value);
    }
  }

  return { dark, semantic };
}

function extractDarkThemeBlock(tokensCss: string): string {
  const match = tokensCss.match(/:root,\s*:root\[data-theme=['"]dark['"]\]\s*\{([^}]*)\}/);
  if (!match) {
    throw new Error("Could not find dark-only ':root, :root[data-theme=\"dark\"]' block in src/webview/styles/tokens.css");
  }
  return match[1];
}

function extractRootSharedBlock(tokensCss: string): string {
  const match = tokensCss.match(/(?:^|\n):root\s*\{([^}]*)\}/);
  if (!match) {
    throw new Error('Could not find shared :root block in src/webview/styles/tokens.css');
  }
  return match[1];
}

function extractColorTokens(declarations: Record<string, string>): Record<string, string> {
  const colors: Record<string, string> = {};
  for (const [prop, value] of Object.entries(declarations)) {
    if (prop.startsWith('--color-')) {
      colors[prop.slice('--color-'.length)] = normalizeColorValue(value);
    }
  }
  return colors;
}

describe('Phase 09 dark-only design tokens & offline font bundling', () => {
  const designSystemMd = readRepoFile('winai/design/DesignSystem.md');
  const styleGuideMd = readRepoFile('winai/design/StyleGuideDarkTheme.md');
  const tokensCss = readRepoFile('src/webview/styles/tokens.css');
  const baseCss = readRepoFile('src/webview/styles/base.css');
  const mainTsx = readRepoFile('src/webview/main.tsx');
  const viteConfig = readRepoFile('vite.config.ts');

  describe('dark-only color token parity (DesignSystem.md & StyleGuideDarkTheme.md vs tokens.css)', () => {
    const designSystemColors = extractDesignColors(designSystemMd, 'winai/design/DesignSystem.md');
    const styleGuideColors = extractDesignColors(styleGuideMd, 'winai/design/StyleGuideDarkTheme.md');

    it('keeps DesignSystem.md and StyleGuideDarkTheme.md in 100% color parity', () => {
      expect(Object.keys(designSystemColors.dark)).toHaveLength(36);
      expect(Object.keys(designSystemColors.semantic)).toHaveLength(17);
      expect(styleGuideColors.dark).toEqual(designSystemColors.dark);
      expect(styleGuideColors.semantic).toEqual(designSystemColors.semantic);
    });

    it('defines a dark-only theme block with color-scheme: dark and no light theme block', () => {
      expect(tokensCss).not.toMatch(/data-theme=['"]light['"]/);
      expect(tokensCss).not.toMatch(/color-scheme:\s*light\b/);

      const darkDecls = parseCssDeclarations(extractDarkThemeBlock(tokensCss));
      expect(darkDecls['color-scheme']).toBe('dark');
    });

    it('matches all 36 colors.dark tokens and all 17 colors.semantic tokens', () => {
      const darkDecls = parseCssDeclarations(extractDarkThemeBlock(tokensCss));
      const cssColors = extractColorTokens(darkDecls);

      const expectedAllColors = {
        ...designSystemColors.dark,
        ...designSystemColors.semantic,
      };

      expect(Object.keys(expectedAllColors)).toHaveLength(53);
      expect(Object.keys(cssColors)).toHaveLength(53);

      for (const [token, expectedValue] of Object.entries(designSystemColors.dark)) {
        expect(cssColors[token]).toBe(expectedValue);
      }
      for (const [token, expectedValue] of Object.entries(designSystemColors.semantic)) {
        expect(cssColors[token]).toBe(expectedValue);
      }

      expect(cssColors).toEqual(expectedAllColors);
      expect(cssColors).toEqual({
        ...styleGuideColors.dark,
        ...styleGuideColors.semantic,
      });
    });
  });

  describe('spacing, radius, motion & font tokens (tokens.css)', () => {
    const rootDecls = parseCssDeclarations(extractRootSharedBlock(tokensCss));

    it('defines the expected spacing scale tokens', () => {
      expect(rootDecls['--space-xs']).toBe('4px');
      expect(rootDecls['--space-sm']).toBe('8px');
      expect(rootDecls['--space-md']).toBe('12px');
      expect(rootDecls['--space-lg']).toBe('16px');
      expect(rootDecls['--space-xl']).toBe('24px');
      expect(rootDecls['--space-section']).toBe('12px');
      expect(rootDecls['--space-page-margin']).toBe('12px');
    });

    it('defines the expected radius scale tokens', () => {
      expect(rootDecls['--radius-sm']).toBe('6px');
      expect(rootDecls['--radius-default']).toBe('12px');
      expect(rootDecls['--radius-md']).toBe('16px');
      expect(rootDecls['--radius-lg']).toBe('20px');
      expect(rootDecls['--radius-xl']).toBe('24px');
      expect(rootDecls['--radius-full']).toBe('9999px');
    });

    it('defines the expected motion timing tokens', () => {
      expect(rootDecls['--motion-state']).toBe('150ms cubic-bezier(0.2, 0, 0, 1)');
      expect(rootDecls['--motion-meter']).toBe('300ms cubic-bezier(0.2, 0, 0, 1)');
      expect(rootDecls['--motion-enter']).toBe('220ms cubic-bezier(0.2, 0, 0, 1)');
    });

    it('defines --font-sans with Nunito Sans and --font-mono with Red Hat Mono', () => {
      expect(rootDecls['--font-sans']).toContain("'Nunito Sans'");
      expect(rootDecls['--font-mono']).toContain("'Red Hat Mono'");
    });
  });

  describe('base styles & accessibility (base.css)', () => {
    it('disables animations and transitions under prefers-reduced-motion: reduce', () => {
      const reducedMotionMatch = baseCss.match(
        /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{([\s\S]*?\})\s*\}/,
      );
      expect(reducedMotionMatch).not.toBeNull();
      const reducedMotionBlock = reducedMotionMatch?.[1] ?? '';
      expect(reducedMotionBlock).toMatch(/animation:\s*none\s*!important/);
      expect(reducedMotionBlock).toMatch(/transition:\s*none\s*!important/);
    });

    it('applies tabular-nums on .type-mono-sm and .tabular-nums', () => {
      const monoSmMatch = baseCss.match(/\.type-mono-sm\s*\{([^}]*)\}/);
      const tabularNumsMatch = baseCss.match(/\.tabular-nums\s*\{([^}]*)\}/);

      expect(monoSmMatch).not.toBeNull();
      expect(tabularNumsMatch).not.toBeNull();

      const monoSmDecls = parseCssDeclarations(monoSmMatch?.[1] ?? '');
      const tabularNumsDecls = parseCssDeclarations(tabularNumsMatch?.[1] ?? '');

      expect(monoSmDecls['font-variant-numeric']).toBe('tabular-nums');
      expect(tabularNumsDecls['font-variant-numeric']).toBe('tabular-nums');
    });

    it('sets overflow-x: hidden on html, body to avoid horizontal scrollbars', () => {
      const htmlBodyMatch = baseCss.match(/html,\s*body\s*\{([^}]*)\}/);
      expect(htmlBodyMatch).not.toBeNull();

      const htmlBodyDecls = parseCssDeclarations(htmlBodyMatch?.[1] ?? '');
      expect(htmlBodyDecls['overflow-x']).toBe('hidden');
    });

    it('defines a :focus-visible focus ring using var(--color-primary)', () => {
      const focusVisibleMatch = baseCss.match(/[^}]*:focus-visible[^{]*\{([^}]*)\}/);
      expect(focusVisibleMatch).not.toBeNull();

      const focusDecls = parseCssDeclarations(focusVisibleMatch?.[1] ?? '');
      expect(focusDecls['outline']).toBe('2px solid var(--color-primary)');
      expect(focusDecls['outline-offset']).toBe('2px');
    });

    it('tunes .type-title-sm and scrollbar thumb tokens for dark sidebar UI', () => {
      const titleSmMatch = baseCss.match(/\.type-title-sm\s*\{([^}]*)\}/);
      expect(titleSmMatch).not.toBeNull();
      const titleSmDecls = parseCssDeclarations(titleSmMatch?.[1] ?? '');
      expect(titleSmDecls['font-size']).toBe('11px');
      expect(titleSmDecls['font-weight']).toBe('700');
      expect(titleSmDecls['line-height']).toBe('16px');
      expect(titleSmDecls['letter-spacing']).toBe('0.6px');
      expect(titleSmDecls['text-transform']).toBe('uppercase');

      const scrollbarThumbMatch = baseCss.match(/::-webkit-scrollbar-thumb\s*\{([^}]*)\}/);
      const scrollbarHoverMatch = baseCss.match(/::-webkit-scrollbar-thumb:hover\s*\{([^}]*)\}/);
      expect(scrollbarThumbMatch).not.toBeNull();
      expect(scrollbarHoverMatch).not.toBeNull();
      expect(parseCssDeclarations(scrollbarThumbMatch?.[1] ?? '')['background']).toBe(
        'var(--color-surface-container-highest)',
      );
      expect(parseCssDeclarations(scrollbarHoverMatch?.[1] ?? '')['background']).toBe(
        'var(--color-outline)',
      );
    });
  });

  describe('offline font bundling & zero external CDN requests', () => {
    it('imports required @fontsource weights in src/webview/main.tsx', () => {
      const requiredFontImports = [
        '@fontsource/nunito-sans/400.css',
        '@fontsource/nunito-sans/500.css',
        '@fontsource/nunito-sans/600.css',
        '@fontsource/nunito-sans/700.css',
        '@fontsource/red-hat-mono/500.css',
      ];

      for (const fontImport of requiredFontImports) {
        expect(mainTsx).toContain(fontImport);
      }
    });

    it('contains zero external http:// or https:// URLs across tokens.css, base.css, and main.tsx', () => {
      const urlPattern = /https?:\/\//i;
      expect(tokensCss).not.toMatch(urlPattern);
      expect(baseCss).not.toMatch(urlPattern);
      expect(mainTsx).not.toMatch(urlPattern);
    });

    it('configures Vite assetsInlineLimit: 0 so font assets are emitted separately for strict CSP', () => {
      expect(viteConfig).toMatch(/assetsInlineLimit\s*:\s*0\b/);
    });
  });
});
