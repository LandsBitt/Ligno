import { chromium } from 'playwright';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://localhost:8099';
const EPUB = path.join(__dirname, 'cidade-das-mares.epub');

const errors = [];
const log = (...a) => console.log(...a);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto(BASE, { waitUntil: 'networkidle' });

// 1. Empty library
await page.getByTestId('lib-header').waitFor({ timeout: 8000 });
log('empty state:', await page.getByTestId('empty-title').textContent().catch(() => '(none)'));

// 2. Import via real file picker
const [chooser] = await Promise.all([
  page.waitForEvent('filechooser'),
  page.getByTestId('import-btn').click(),
]);
await chooser.setFiles(EPUB);

// 3. Book appears
await page.getByTestId('book').first().waitFor({ timeout: 10000 });
log('imported:', await page.getByTestId('book-title').first().textContent(),
    '| cover img:', await page.locator('[data-testid=book] img').count());
await page.screenshot({ path: path.join(__dirname, 'shot-library.png') });

// 4. Open reader
await page.getByTestId('book').first().click();
await page.getByTestId('reader-content').waitFor({ timeout: 10000 });
await page.waitForTimeout(900);
log('reader:', await page.getByTestId('reader-title').textContent(),
    '|', await page.getByTestId('loc-label').textContent(),
    '|', await page.getByTestId('prog-pct').textContent());
log('paragraphs:', await page.locator('[data-testid=reader-content] p').count());
await page.screenshot({ path: path.join(__dirname, 'shot-reader.png') });

// 5. Turn pages
for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(500); }
log('after 3x next:', await page.getByTestId('loc-label').textContent());

// 6. Appearance panel: theme + font + size
// move the mouse over the toolbar first (chrome auto-hides while reading)
await page.mouse.move(1200, 32);
await page.getByTestId('appearance-btn').click();
await page.getByTestId('panel').waitFor({ timeout: 5000 });
await page.locator('button:has-text("Escuro")').click();
await page.waitForTimeout(250);
await page.locator('button:has-text("Georgia")').click();
await page.waitForTimeout(250);
await page.getByTestId('size-input').evaluate((el) => { el.value = 26; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(__dirname, 'shot-panel-dark.png') });
log('theme bg:', await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--page-bg').trim()));
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

// 7. TOC jump to chapter 3
await page.mouse.move(200, 32);
await page.getByTestId('toc-btn').click();
await page.getByTestId('toc-item').first().waitFor({ timeout: 5000 });
log('toc items:', await page.getByTestId('toc-item').count());
await page.getByTestId('toc-item').nth(2).click();
await page.waitForTimeout(800);
log('after TOC jump:', await page.getByTestId('loc-label').textContent());

// 8. Scroll mode
await page.mouse.move(640, 410);
await page.getByTestId('mode-btn').click();
await page.waitForTimeout(700);
log('scroll viewport visible:', await page.getByTestId('scroll-viewport').isVisible());

// 9. Persistence across reload
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.getByTestId('book').first().waitFor({ timeout: 8000 });
log('after reload, status:', await page.getByTestId('book-status').first().textContent());

log('\nERRORS:', errors.length);
errors.forEach((e) => log('  ' + e));

await browser.close();
process.exit(errors.length ? 1 : 0);
