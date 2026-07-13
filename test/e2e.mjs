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

// 4. Open reader (page 1)
await page.getByTestId('book').first().click();
await page.getByTestId('reader-content').waitFor({ timeout: 10000 });
await page.waitForTimeout(900);
log('reader:', await page.getByTestId('reader-title').textContent(),
    '|', await page.getByTestId('loc-label').textContent());
log('paragraphs:', await page.locator('[data-testid=reader-content] p').count());

// 5. Highlights — select a visible range on page 1 and highlight it
await page.evaluate(() => {
  const p = document.querySelector('[data-testid=reader-content] p');
  const node = p.firstChild;
  const r = document.createRange();
  r.setStart(node, 0);
  r.setEnd(node, Math.min(24, node.textContent.length));
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
});
await page.waitForTimeout(300);
await page.locator('button:has-text("Destacar")').click();
await page.waitForTimeout(400);
log('marks after highlight:', await page.locator('[data-testid=reader-content] mark.ligno-hl').count());

// annotations drawer lists it
await page.mouse.move(600, 32);
await page.getByTestId('notes-btn').click();
await page.getByTestId('note-item').first().waitFor({ timeout: 4000 });
log('annotations listed:', await page.getByTestId('note-item').count());
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

// 6. Turn pages
for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(450); }
log('after 3x next:', await page.getByTestId('loc-label').textContent());

// 7. Appearance panel: theme + font + size
await page.mouse.move(1200, 32);
await page.getByTestId('appearance-btn').click();
await page.getByTestId('panel').waitFor({ timeout: 5000 });
await page.locator('button:has-text("Escuro")').click();
await page.waitForTimeout(200);
await page.locator('button:has-text("Georgia")').click();
await page.waitForTimeout(200);
await page.getByTestId('size-input').evaluate((el) => { el.value = 26; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(__dirname, 'shot-panel-dark.png') });
log('theme bg:', await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--page-bg').trim()));
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

// 8. TOC jump to chapter 3
await page.mouse.move(200, 32);
await page.getByTestId('toc-btn').click();
await page.getByTestId('toc-item').first().waitFor({ timeout: 5000 });
log('toc items:', await page.getByTestId('toc-item').count());
await page.getByTestId('toc-item').nth(2).click();
await page.waitForTimeout(800);
log('after TOC jump:', await page.getByTestId('loc-label').textContent());

// 9. Scroll mode
await page.mouse.move(640, 410);
await page.getByTestId('mode-btn').click();
await page.waitForTimeout(700);
log('scroll viewport visible:', await page.getByTestId('scroll-viewport').isVisible());

// 10. Persistence across reload
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.getByTestId('book').first().waitFor({ timeout: 8000 });
log('after reload, status:', await page.getByTestId('book-status').first().textContent());

// 11. Reopen book (resumes in scroll mode), verify highlight persisted, jump to it
await page.getByTestId('book').first().click();
await page.getByTestId('notes-btn').waitFor({ timeout: 10000 });  // chrome ready
await page.waitForTimeout(900);
await page.mouse.move(600, 32);
await page.getByTestId('notes-btn').click();
await page.getByTestId('note-item').first().waitFor({ timeout: 4000 });
log('annotations after reopen (persisted):', await page.getByTestId('note-item').count());
await page.getByTestId('note-item').first().click();  // jump to highlight
await page.waitForTimeout(700);
log('marks visible after jump:', await page.locator('mark.ligno-hl').count());

log('\nERRORS:', errors.length);
errors.forEach((e) => log('  ' + e));

await browser.close();
process.exit(errors.length ? 1 : 0);
