import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '..');

interface PackagePublishShape {
  name: string;
  displayName: string;
  description: string;
  license: string;
  icon: string;
  galleryBanner: { color: string; theme: string };
  categories: string[];
  keywords: string[];
  repository: { type: string; url: string };
  homepage: string;
  bugs: { url: string };
  contributes: {
    configuration: {
      properties: Record<string, unknown>;
    };
  };
}

describe('Phase 18: Legal compliance, licensing, and Marketplace publish prep', () => {
  const pkg = JSON.parse(
    readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'),
  ) as PackagePublishShape;

  it('populates required VS Code Marketplace and Open VSX publishing metadata', () => {
    expect(pkg.license).toBe('MIT');
    expect(pkg.icon).toBe('media/icon.png');
    expect(pkg.galleryBanner).toEqual({ color: '#131316', theme: 'dark' });
    expect(pkg.categories).toEqual(expect.arrayContaining(['AI', 'Visualization', 'Other']));
    expect(pkg.keywords).toEqual(
      expect.arrayContaining(['antigravity', 'ai', 'quota', 'monitor', 'gemini', 'claude']),
    );
    expect(pkg.repository).toEqual({
      type: 'git',
      url: 'https://github.com/Winlentia/aistatus-for-antigravity.git',
    });
    expect(pkg.homepage).toBe('https://github.com/Winlentia/aistatus-for-antigravity#readme');
    expect(pkg.bugs).toEqual({
      url: 'https://github.com/Winlentia/aistatus-for-antigravity/issues',
    });
    expect(pkg.description.length).toBeGreaterThan(20);
  });

  it('ships a valid PNG Marketplace icon >= 128x128 at media/icon.png', () => {
    const iconPath = path.join(ROOT_DIR, pkg.icon);
    expect(existsSync(iconPath)).toBe(true);

    const bytes = readFileSync(iconPath);
    expect(bytes.length).toBeGreaterThan(24);
    // PNG magic header: 89 50 4E 47 0D 0A 1A 0A
    expect(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    // IHDR chunk width and height (big-endian uint32 at offsets 16 and 20)
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    expect(width).toBeGreaterThanOrEqual(128);
    expect(height).toBeGreaterThanOrEqual(128);
    expect(width).toBe(height);
  });

  it('includes MIT LICENSE and THIRD_PARTY_NOTICES.md with OFL-1.1 and runtime dependency notices', () => {
    const license = readFileSync(path.join(ROOT_DIR, 'LICENSE'), 'utf8');
    expect(license).toContain('MIT License');
    expect(license).toContain('Copyright (c) 2026 Winlentia');

    const notices = readFileSync(path.join(ROOT_DIR, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    expect(notices).toContain('@fontsource/nunito-sans');
    expect(notices).toContain('@fontsource/red-hat-mono');
    expect(notices).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(notices).toContain('react');
    expect(notices).toContain('react-dom');
    expect(notices).toContain('react-markdown');
    expect(notices).toContain('remark-gfm');
    expect(notices).toContain('lucide-react');
    expect(notices).toContain('n2ns/antigravity-panel');
  });

  it('includes README.md and CHANGELOG.md with privacy, disclaimer, settings, and zero SVG embeds', () => {
    const readme = readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
    expect(readme).toContain('# AIStatus for Antigravity');
    expect(readme).toContain('Privacy & Security');
    expect(readme).toContain('Not affiliated with, endorsed by, or sponsored by Google LLC');
    expect(readme).toContain('Google Antigravity');
    expect(readme).toContain('n2ns/antigravity-panel');
    expect(readme).toContain('THIRD_PARTY_NOTICES.md');
    expect(readme).not.toMatch(/!\[[^\]]*\]\([^)]*\.svg(?:\?[^)]*)?\)/i);
    expect(readme).not.toMatch(/<img[^>]+src=["'][^"']*\.svg/i);

    for (const settingKey of Object.keys(pkg.contributes.configuration.properties)) {
      expect(readme).toContain(settingKey);
    }

    const changelog = readFileSync(path.join(ROOT_DIR, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('# Changelog');
    expect(changelog).toContain('AIStatus for Antigravity');
  });

  it('configures .gitignore and .vscodeignore to exclude private/dev files while keeping legal files', () => {
    const gitignore = readFileSync(path.join(ROOT_DIR, '.gitignore'), 'utf8');
    for (const entry of ['node_modules/', 'dist/', 'production-builds/', '*.vsix', 'winai/']) {
      expect(gitignore).toContain(entry);
    }

    const vscodeignore = readFileSync(path.join(ROOT_DIR, '.vscodeignore'), 'utf8');
    for (const excluded of ['winai/**', 'src/**', 'tests/**', 'node_modules/**', 'production-builds/**']) {
      expect(vscodeignore).toContain(excluded);
    }
    for (const mustKeep of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'README.md', 'CHANGELOG.md', 'media/']) {
      expect(vscodeignore).not.toContain(mustKeep);
    }
  });
});
