import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({}));

import { MD_PREVIEW_STATE_KEY } from '../src/extension/services/mdPreviewService';
import { CONFIG_SECTION } from '../src/extension/services/settingsService';
import { FOCUS_SIDEBAR_COMMAND } from '../src/extension/services/statusBarController';
import { SidebarViewProvider } from '../src/extension/sidebarProvider';

const ROOT_DIR = path.resolve(__dirname, '..');

interface PackageJsonShape {
  name: string;
  displayName: string;
  version: string;
  contributes: {
    viewsContainers: {
      activitybar: Array<{ id: string; title: string; icon: string }>;
    };
    views: Record<string, Array<{ type: string; id: string; name: string }>>;
    commands: Array<{ command: string; title: string; category: string }>;
    menus: {
      'explorer/context': Array<{ command: string; when: string; group: string }>;
    };
    configuration: {
      title: string;
      properties: Record<string, { description?: string; deprecationMessage?: string }>;
    };
  };
}

describe('Phase 17: AIStatus for Antigravity rebrand contracts', () => {
  const pkg = JSON.parse(
    readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'),
  ) as PackageJsonShape;

  it('exposes trademark-safe package, view container, and sidebar view identifiers', () => {
    expect(pkg.name).toBe('aistatus-for-antigravity');
    expect(pkg.displayName).toBe('AIStatus for Antigravity');
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);

    const activityBar = pkg.contributes.viewsContainers.activitybar;
    expect(activityBar).toHaveLength(1);
    expect(activityBar[0]).toEqual({
      id: 'aiStatus',
      title: 'AIStatus for Antigravity',
      icon: 'media/aistatus-icon.svg',
    });

    expect(pkg.contributes.views.aiStatus).toEqual([
      {
        type: 'webview',
        id: 'aiStatus.sidebarView',
        name: 'AIStatus',
      },
    ]);
    expect(pkg.contributes.views).not.toHaveProperty('antigravityHelper');
  });

  it('prefixes all contributed commands, menus, and configuration keys with aiStatus.*', () => {
    const commandIds = pkg.contributes.commands.map((entry) => entry.command);
    expect(commandIds).toEqual([
      'aiStatus.refresh',
      'aiStatus.openSettings',
      'aiStatus.testSound',
      'aiStatus.selectPreviewFile',
      'aiStatus.pinPreviewFile',
      'aiStatus.openFloatingWindow',
      'aiStatus.hardReset',
    ]);
    for (const command of pkg.contributes.commands) {
      expect(command.category).toBe('AIStatus for Antigravity');
    }

    expect(pkg.contributes.menus['explorer/context'][0]?.command).toBe(
      'aiStatus.pinPreviewFile',
    );

    expect(pkg.contributes.configuration.title).toBe('AIStatus for Antigravity');
    const propKeys = Object.keys(pkg.contributes.configuration.properties);
    expect(propKeys).toHaveLength(23);
    for (const key of propKeys) {
      expect(key.startsWith('aiStatus.')).toBe(true);
    }

    const themeMode = pkg.contributes.configuration.properties['aiStatus.themeMode'];
    expect(themeMode?.description).toContain('AIStatus for Antigravity');
    expect(themeMode?.deprecationMessage).toContain('AIStatus for Antigravity');
  });

  it('ships media/aistatus-icon.svg with currentColor stroke and removes the legacy SVG', () => {
    const newIconPath = path.join(ROOT_DIR, 'media/aistatus-icon.svg');
    const oldIconPath = path.join(ROOT_DIR, 'media/antigravity-helper-icon.svg');

    expect(existsSync(newIconPath)).toBe(true);
    expect(existsSync(oldIconPath)).toBe(false);

    const svg = readFileSync(newIconPath, 'utf8');
    expect(svg).toContain('viewBox="0 0 24 24"');
    expect(svg).toContain('stroke="currentColor"');
  });

  it('aligns Extension Host constants and webview HTML title with manifest identifiers', () => {
    expect(CONFIG_SECTION).toBe('aiStatus');
    expect(SidebarViewProvider.viewType).toBe('aiStatus.sidebarView');
    expect(FOCUS_SIDEBAR_COMMAND).toBe('aiStatus.sidebarView.focus');
    expect(MD_PREVIEW_STATE_KEY).toBe('aiStatus.mdPreviewState');

    const indexHtml = readFileSync(
      path.join(ROOT_DIR, 'src/webview/index.html'),
      'utf8',
    );
    expect(indexHtml).toContain('<title>AIStatus</title>');
  });
});
