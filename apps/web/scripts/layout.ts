/**
 * Opens the app at the viewports the layout has to fit, screenshots each one and
 * fails if any of them scrolls — the check the board-layout skill asks for after
 * every change to `--pt`, the `board-*` tokens or the page chrome around them.
 *
 *   pnpm --filter @backgammon/web layout
 *   pnpm --filter @backgammon/web layout --only phone --out /some/dir
 *
 * It starts its own Vite dev server, so nothing else needs to be running. Each
 * viewport is checked twice: on the opening screen, and after the first roll,
 * when the dice and the turn's controls are on the board. Before either, it
 * checks the status-bar strip an installed app pins to the top.
 */
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer } from 'vite';

interface Viewport {
  name: string;
  width: number;
  height: number;
  /** Honours `<meta name="viewport">` and touch, as a phone would. */
  mobile: boolean;
}

// The phones are the cases that break: the smallest of each orientation, plus
// common modern sizes up to a Pro Max. 568 × 320 is the one DECISIONS.md measures the landscape
// sidebar against.
const VIEWPORTS: Viewport[] = [
  { name: 'phone-portrait-375x667', width: 375, height: 667, mobile: true },
  { name: 'phone-portrait-390x844', width: 390, height: 844, mobile: true },
  { name: 'phone-portrait-440x956', width: 440, height: 956, mobile: true },
  { name: 'phone-landscape-568x320', width: 568, height: 320, mobile: true },
  { name: 'phone-landscape-844x390', width: 844, height: 390, mobile: true },
  { name: 'tablet-portrait-820x1180', width: 820, height: 1180, mobile: true },
  { name: 'desktop-1440x900', width: 1440, height: 900, mobile: false },
];

// Claude Code on the web ships a Chromium here that may not match the
// installed Playwright's revision; anywhere else, `pnpm exec playwright install
// chromium` provides the one Playwright expects.
const CONTAINER_CHROMIUM = '/opt/pw-browsers/chromium';

interface Measure {
  scrollW: number;
  scrollH: number;
  innerW: number;
  innerH: number;
  /** Width of one point, untransformed, so it reads the same rotated or not. */
  point: number;
}

const measure = (page: Page): Promise<Measure> =>
  page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    const point = document.querySelector<HTMLElement>('.board-point');
    return {
      scrollW: root.scrollWidth,
      scrollH: root.scrollHeight,
      innerW: window.innerWidth,
      innerH: window.innerHeight,
      point: point?.offsetWidth ?? 0,
    };
  });

/**
 * Checks `.status-bar-strip` (index.css) as a home-screen install would show it,
 * and returns what is wrong with it, if anything.
 *
 * Chromium cannot be put in `display-mode: standalone`, from Playwright or over
 * CDP, so this finds the shipped `@media (display-mode: standalone)` rule in the
 * CSSOM and applies its body unconditionally — the real declarations, not a
 * copy kept here. What it cannot check is the point of the strip: that iOS drops
 * its status-bar blur for it. That still wants an installed app on a device.
 */
const checkStatusBarStrip = async (page: Page): Promise<string[]> => {
  const readStrip = () =>
    page.evaluate(() => {
      const strip = document.querySelector<HTMLElement>('.status-bar-strip');
      const board = document.querySelector<HTMLElement>('.board-point');
      if (!strip || !board) return null;
      const style = getComputedStyle(strip);
      const rect = strip.getBoundingClientRect();
      return {
        display: style.display,
        position: style.position,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        pointerEvents: style.pointerEvents,
        backgroundClip: style.backgroundClip,
        backgroundColor: style.backgroundColor,
        canvas: getComputedStyle(document.body).backgroundColor,
        boardTop: board.getBoundingClientRect().top,
      };
    });

  const tab = await readStrip();
  if (!tab) return ['no .status-bar-strip in the page'];
  const problems: string[] = [];
  if (tab.display !== 'none') problems.push(`shows in a browser tab (display: ${tab.display})`);

  // A stack rather than a recursive helper: tsx wraps a named inner function in
  // `__name(…)`, which does not exist in the page the callback is sent to.
  const standaloneCss = await page.evaluate(() => {
    const found: string[] = [];
    const pending = Array.from(document.styleSheets, (sheet) => sheet.cssRules);
    for (let rules = pending.pop(); rules; rules = pending.pop()) {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSMediaRule && rule.conditionText === '(display-mode: standalone)') {
          if (rule.cssText.includes('.status-bar-strip')) found.push(...Array.from(rule.cssRules, (r) => r.cssText));
        } else if ('cssRules' in rule) {
          pending.push((rule as CSSGroupingRule).cssRules);
        }
      }
    }
    return found.join('\n');
  });
  if (!standaloneCss) return [...problems, 'no (display-mode: standalone) rule for .status-bar-strip'];
  const tag = await page.addStyleTag({ content: standaloneCss });

  const app = await readStrip();
  await tag.evaluate((node: Element) => node.remove());
  if (!app) return [...problems, 'the strip left the page'];
  if (app.display !== 'block' || app.position !== 'fixed' || app.top !== 0) {
    problems.push(`not pinned to the top (${app.display}, ${app.position}, top ${app.top})`);
  }
  if (app.width !== page.viewportSize()?.width || app.height !== 11) {
    problems.push(`not an 11px strip across the screen (${app.width}×${app.height})`);
  }
  if (app.pointerEvents !== 'none') problems.push('takes pointer events, so it would swallow taps on the header');
  // Clipped to text it does not have, so the page never shows it…
  if (app.backgroundClip !== 'text') problems.push(`visible on the page (background-clip: ${app.backgroundClip})`);
  // …while iOS still reads this colour for the bar.
  if (app.backgroundColor !== app.canvas || app.backgroundColor === 'rgba(0, 0, 0, 0)') {
    problems.push(`tints the bar ${app.backgroundColor}, not the canvas ${app.canvas}`);
  }
  if (app.boardTop !== tab.boardTop) problems.push(`moves the board (top ${tab.boardTop} → ${app.boardTop})`);
  return problems;
};

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: join(tmpdir(), 'backgammon-layout') },
      only: { type: 'string' },
    },
  });
  const out = resolve(values.out);
  await mkdir(out, { recursive: true });
  const viewports = VIEWPORTS.filter((v) => !values.only || v.name.includes(values.only));
  // A typo here would otherwise check nothing and report success.
  if (viewports.length === 0) {
    throw new Error(`--only ${values.only} matches no viewport: ${VIEWPORTS.map((v) => v.name).join(', ')}`);
  }

  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { port: 0, strictPort: false },
    logLevel: 'error',
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error('the dev server did not report a URL');

  const executablePath = process.env.CHROMIUM_PATH ?? (existsSync(CONTAINER_CHROMIUM) ? CONTAINER_CHROMIUM : undefined);
  // Launched inside the server's try, so a missing browser still closes Vite;
  // an open server keeps the process alive and the command would never return.
  let browser: Browser | undefined;
  let failures = 0;
  try {
    browser = await chromium.launch({ executablePath });
    for (const v of viewports) {
      const context = await browser.newContext({
        viewport: { width: v.width, height: v.height },
        deviceScaleFactor: 2,
        isMobile: v.mobile,
        hasTouch: v.mobile,
      });
      const page = await context.newPage();
      await page.goto(url);
      await page.locator('.board-point').first().waitFor();

      const stripProblems = await checkStatusBarStrip(page);
      if (stripProblems.length > 0) failures++;
      console.info(
        `${stripProblems.length > 0 ? '✗' : '✓'} ${v.name} status-bar strip: ${stripProblems.join('; ') || 'invisible, pinned, canvas-tinted, moves nothing'}`,
      );

      const states: [string, () => Promise<void>][] = [
        ['start', async () => {}],
        // Exact, because "Lancer auto" is a checkbox label right beside it.
        ['rolled', () => page.getByRole('button', { name: 'Lancer', exact: true }).click()],
      ];
      for (const [state, reach] of states) {
        await reach();
        // Lets the dice and any checker flight settle before the measurement.
        await page.waitForTimeout(400);
        const m = await measure(page);
        const file = join(out, `${v.name}-${state}.png`);
        await page.screenshot({ path: file });
        const overflow = m.scrollW > m.innerW || m.scrollH > m.innerH;
        if (overflow) failures++;
        const verdict = overflow ? `SCROLLS (page ${m.scrollW}×${m.scrollH})` : 'fits';
        console.info(`${overflow ? '✗' : '✓'} ${v.name} ${state}: ${verdict}, point ${m.point}px → ${file}`);
      }
      await context.close();
    }
  } finally {
    await browser?.close();
    await server.close();
  }
  if (failures > 0) {
    console.error(
      `${failures} check(s) failed; the page must fit the viewport exactly, and the strip stay as described.`,
    );
    process.exitCode = 1;
  }
};

await main();
