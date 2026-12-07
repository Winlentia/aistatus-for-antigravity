import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { SCREENSHOT_SCENARIOS } from './screenshot-fixtures.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const WEBVIEW_DIST_DIR = path.join(REPO_ROOT, 'dist', 'webview');
const SCREENSHOTS_DIR = path.join(REPO_ROOT, 'media', 'screenshots');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

const CHROME_CANDIDATES = [
  // macOS
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  // Linux
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

export function parseCliArgs(argv) {
  let onlyRaw = null;
  let skipBuild = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--skip-build') {
      skipBuild = true;
      continue;
    }

    if (arg === '--only') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --only. Expected comma-separated scenario IDs.');
      }
      onlyRaw = next;
      i += 1;
      continue;
    }

    if (arg.startsWith('--only=')) {
      onlyRaw = arg.slice('--only='.length);
      if (!onlyRaw) {
        throw new Error('Empty value for --only=. Expected comma-separated scenario IDs.');
      }
      continue;
    }

    throw new Error(`Unknown argument: ${arg}. Supported flags: --only <id1,id2>, --skip-build`);
  }

  const validIds = SCREENSHOT_SCENARIOS.map((scenario) => scenario.id);
  if (onlyRaw === null) {
    return { scenarios: SCREENSHOT_SCENARIOS, skipBuild };
  }

  const requestedIds = onlyRaw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (requestedIds.length === 0) {
    throw new Error(
      `No scenario IDs provided to --only. Valid scenario IDs: ${validIds.join(', ')}`,
    );
  }

  const validIdSet = new Set(validIds);
  const unknownIds = requestedIds.filter((id) => !validIdSet.has(id));
  if (unknownIds.length > 0) {
    throw new Error(
      `Unknown scenario ID(s): ${unknownIds.join(', ')}. Valid scenario IDs: ${validIds.join(', ')}`,
    );
  }

  const requestedSet = new Set(requestedIds);
  const scenarios = SCREENSHOT_SCENARIOS.filter((scenario) => requestedSet.has(scenario.id));
  return { scenarios, skipBuild };
}

function isExistingFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveChromeExecutable() {
  const envChromePath = process.env.CHROME_PATH?.trim();
  if (envChromePath) {
    if (!isExistingFile(envChromePath)) {
      throw new Error(
        `CHROME_PATH is set to "${envChromePath}", but no executable file exists at that path.`,
      );
    }
    return envChromePath;
  }

  for (const candidate of CHROME_CANDIDATES) {
    if (isExistingFile(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Could not locate a local Chrome/Chromium executable. Checked:\n${CHROME_CANDIDATES.map((p) => `  - ${p}`).join('\n')}\nSet CHROME_PATH=/path/to/chrome to specify one explicitly.`,
  );
}

function ensureWebviewBuild(skipBuild) {
  const indexPath = path.join(WEBVIEW_DIST_DIR, 'index.html');
  if (fs.existsSync(indexPath)) {
    return;
  }

  if (skipBuild) {
    throw new Error(
      `Webview bundle not found at ${path.relative(REPO_ROOT, indexPath)} and --skip-build was set. Run "npm run build:webview" first.`,
    );
  }

  console.log('Building webview bundle (dist/webview/index.html missing)...');
  execFileSync('npm', ['run', 'build:webview'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  if (!fs.existsSync(indexPath)) {
    throw new Error(`Webview build completed, but ${indexPath} is still missing.`);
  }
}

export function injectFloatingWindowMode(html) {
  const rootTagPattern = /<div\s+id=["']root["']\s*>/;
  if (!rootTagPattern.test(html)) {
    throw new Error('Could not find <div id="root"> in dist/webview/index.html to inject window mode.');
  }
  return html.replace(rootTagPattern, '<div id="root" data-window-mode="floating">');
}

function startWebviewServer() {
  const server = http.createServer((req, res) => {
    try {
      const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      let pathname;
      try {
        pathname = decodeURIComponent(requestUrl.pathname);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }

      const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const resolvedPath = path.resolve(WEBVIEW_DIST_DIR, relativePath);
      const relCheck = path.relative(WEBVIEW_DIST_DIR, resolvedPath);
      if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const ext = path.extname(resolvedPath).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';

      if (resolvedPath === path.join(WEBVIEW_DIST_DIR, 'index.html')) {
        let html = fs.readFileSync(resolvedPath, 'utf8');
        if (requestUrl.searchParams.get('windowMode') === 'floating') {
          html = injectFloatingWindowMode(html);
        }
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      const body = fs.readFileSync(resolvedPath);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
      });
      res.end(body);
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(error instanceof Error ? error.message : 'Internal Server Error');
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Failed to bind loopback HTTP server to an ephemeral port.'));
        return;
      }
      resolve({ server, port: address.port });
    });
  });
}

async function closeServer(server) {
  if (!server) {
    return;
  }
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  await new Promise((resolve) => {
    server.close(() => resolve());
  });
}

async function waitTwoAnimationFrames(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        globalThis.requestAnimationFrame(() => {
          globalThis.requestAnimationFrame(() => resolve());
        });
      }),
  );
}

async function runPostActions(page, postActions) {
  if (!Array.isArray(postActions) || postActions.length === 0) {
    return;
  }

  for (const action of postActions) {
    if (action.type === 'wait') {
      await page.waitForTimeout(action.ms);
    } else if (action.type === 'click') {
      await page.locator(action.selector).click();
    } else if (action.type === 'scroll') {
      await page.evaluate(
        ({ selector, top }) => {
          const target = globalThis.document.querySelector(selector);
          if (!target) {
            throw new Error(`Scroll target not found for selector: ${selector}`);
          }
          target.scrollTop = top;
        },
        { selector: action.selector, top: action.top },
      );
    } else {
      throw new Error(`Unsupported postAction type: ${String(action?.type)}`);
    }
  }
}

async function captureScenario(browser, port, scenario) {
  const context = await browser.newContext({
    viewport: scenario.viewport,
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
    colorScheme: 'dark',
  });

  try {
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    await page.addInitScript((initialState) => {
      let state = initialState;
      globalThis.acquireVsCodeApi = () => ({
        postMessage() {},
        getState: () => state,
        setState: (next) => {
          state = next;
        },
      });
    }, scenario.persistedState ?? null);

    const query = scenario.windowMode === 'floating' ? '?windowMode=floating' : '';
    await page.goto(`http://127.0.0.1:${port}/${query}`, {
      waitUntil: 'networkidle',
    });

    await page.evaluate(() => globalThis.document.fonts.ready);

    if (Array.isArray(scenario.messages) && scenario.messages.length > 0) {
      await page.evaluate((messages) => {
        for (const message of messages) {
          globalThis.postMessage(message, '*');
        }
      }, scenario.messages);
    }

    await waitTwoAnimationFrames(page);
    await runPostActions(page, scenario.postActions);
    await waitTwoAnimationFrames(page);
    await page.waitForTimeout(150);

    if (pageErrors.length > 0) {
      const details = pageErrors
        .map((err) => (err instanceof Error ? err.message : String(err)))
        .join('; ');
      throw new Error(`Webview runtime error in "${scenario.id}": ${details}`);
    }

    const outputPath = path.join(SCREENSHOTS_DIR, scenario.filename);
    await page.screenshot({
      path: outputPath,
      type: 'png',
      animations: 'disabled',
    });

    const stat = fs.statSync(outputPath);
    const relativeOutputPath = path.relative(REPO_ROOT, outputPath);
    const pixelWidth = scenario.viewport.width * 2;
    const pixelHeight = scenario.viewport.height * 2;
    const sizeKb = (stat.size / 1024).toFixed(1);
    console.log(`Captured ${relativeOutputPath} (${pixelWidth}x${pixelHeight}, ${sizeKb} KB)`);
  } finally {
    await context.close();
  }
}

async function main() {
  const { scenarios, skipBuild } = parseCliArgs(process.argv.slice(2));
  ensureWebviewBuild(skipBuild);
  const executablePath = resolveChromeExecutable();

  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  let server = null;
  let browser = null;

  try {
    const started = await startWebviewServer();
    server = started.server;

    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none'],
    });

    for (const scenario of scenarios) {
      await captureScenario(browser, started.port, scenario);
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    await closeServer(server);
  }
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === __filename;

if (isEntrypoint) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
