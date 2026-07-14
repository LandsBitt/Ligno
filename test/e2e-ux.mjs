/* Regression test for the UX batch: swipe page-turn, note modal (no
   prompt()), in-book search, import dedupe, undo-delete, Blob covers.
   Run: npm run preview & BASE=http://localhost:8099 node test/e2e-ux.mjs */
import { chromium } from 'playwright';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://localhost:8099';
const EPUB = path.join(__dirname, 'cidade-das-mares.epub');

const errors = [];
const checks = [];
const check = (name, ok, extra = '') => { checks.push([name, ok]); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1100, height: 760 }, hasTouch: true })).newPage();
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.getByTestId('lib-header').waitFor({ timeout: 8000 });

// 1. Import → cover must render from the Blob store (meta.cover is null now)
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import-btn').click()]);
await chooser.setFiles(EPUB);
await page.getByTestId('book').first().waitFor({ timeout: 10000 });
await page.waitForTimeout(400);
check('capa renderiza a partir do Blob', await page.locator('[data-testid=book] img').count() === 1);

// 2. Import the same file again → dedupe keeps a single book
const [chooser2] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import-btn').click()]);
await chooser2.setFiles(EPUB);
await page.waitForTimeout(1200);
check('dedupe de import', await page.getByTestId('book').count() === 1);

// 3. Open reader; swipe left with a synthetic touch drag → next page
await page.getByTestId('book').first().click();
await page.getByTestId('reader-content').waitFor({ timeout: 10000 });
await page.waitForTimeout(1000);
const locBefore = await page.getByTestId('loc-label').textContent();
await page.evaluate(() => {
  const el = document.querySelector('[data-testid=reader-content]');
  const mk = (type, x, cancelable = true) => {
    const touch = new Touch({ identifier: 7, target: el, clientX: x, clientY: 380 });
    el.dispatchEvent(new TouchEvent(type, {
      bubbles: true, cancelable,
      touches: type === 'touchend' ? [] : [touch],
      changedTouches: [touch],
    }));
  };
  mk('touchstart', 600);
  for (let x = 580; x >= 340; x -= 40) mk('touchmove', x);
  mk('touchend', 340);
});
await page.waitForTimeout(800);
const locAfterSwipe = await page.getByTestId('loc-label').textContent();
check('swipe vira página', locBefore !== locAfterSwipe && /Página 2/.test(locAfterSwipe), `${locBefore} → ${locAfterSwipe}`);

// 4. Note via own modal (prompt() would hang headless — modal must appear)
await page.evaluate(() => {
  const content = document.querySelector('[data-testid=reader-content]');
  const vp = content.parentElement.getBoundingClientRect();
  // pick a paragraph that is on the CURRENTLY VISIBLE page (columns translate)
  const p = Array.from(content.querySelectorAll('p')).find((el) => {
    const r = el.getBoundingClientRect();
    return el.firstChild?.nodeType === 3 && r.left >= vp.left - 2 && r.left < vp.right && r.top < vp.bottom;
  });
  const r = document.createRange();
  r.setStart(p.firstChild, 0); r.setEnd(p.firstChild, Math.min(20, p.firstChild.textContent.length));
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
});
await page.waitForTimeout(400);
await page.locator('button:has-text("Nota")').first().click();
await page.getByTestId('modal-input').waitFor({ timeout: 4000 });
await page.getByTestId('modal-input').fill('Anotação via modal próprio');
await page.getByTestId('modal-save').click();
await page.waitForTimeout(500);
check('nota via modal próprio', await page.locator('[data-testid=reader-content] mark.ligno-hl').count() >= 1);

// 5. In-book search: find a word, jump to it, flash marker appears
await page.mouse.move(600, 32);
await page.getByTestId('search-btn').click();
await page.getByTestId('book-search-input').waitFor({ timeout: 4000 });
await page.getByTestId('book-search-input').fill('limiar');
await page.getByTestId('search-result').first().waitFor({ timeout: 6000 });
const nResults = await page.getByTestId('search-result').count();
await page.getByTestId('search-result').first().click();
await page.waitForTimeout(900);
const findMarks = await page.locator('[data-testid=reader-content] mark.ligno-find').count();
check('busca no livro + salto com flash', nResults > 0 && findMarks >= 1, `${nResults} resultados`);

// 6. Back to library: delete with undo
await page.mouse.move(200, 32);
await page.locator('button:has-text("Biblioteca")').click();
await page.getByTestId('book').first().waitFor({ timeout: 8000 });
await page.getByTestId('book').first().hover();
await page.locator('[data-testid=book] button[title="Remover"]').click();
await page.waitForTimeout(300);
const hiddenAfterDelete = await page.getByTestId('book').count() === 0;
await page.locator('.toast-action:has-text("Desfazer")').click();
await page.waitForTimeout(400);
check('remover + Desfazer restaura', hiddenAfterDelete && await page.getByTestId('book').count() === 1);

// 7. Delete again and let it expire → really gone (survives reload)
await page.getByTestId('book').first().hover();
await page.locator('[data-testid=book] button[title="Remover"]').click();
await page.waitForTimeout(5600);
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.getByTestId('lib-header').waitFor({ timeout: 8000 });
await page.waitForTimeout(500);
check('remoção efetivada após expirar', await page.getByTestId('book').count() === 0);

console.log('\nERRORS:', errors.length);
errors.forEach((e) => console.log('  ' + e));
const allOk = checks.every(([, ok]) => ok) && errors.length === 0;
console.log(allOk ? '\nUX BATCH: OK' : '\nUX BATCH: FAIL');
await browser.close();
process.exit(allOk ? 0 : 1);
