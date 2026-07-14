/* Verifies the char-offset reading position:
   1. import book, go to page 4 of section, capture first visible text
   2. reload in a much smaller window (different pagination)
   3. the same text must be on the restored page
   4. also: switch paged->scroll — same text near viewport top */
import { chromium } from 'playwright';
import path from 'path';
import { fileURLToPath } from 'url';

const BASE = process.env.BASE || 'http://localhost:8099';
const EPUB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cidade-das-mares.epub');

const errors = [];
const browser = await chromium.launch();

// Helper: text of the first ~60 visible chars on the current page (paged mode)
const firstVisibleText = () => {
  const content = document.querySelector('[data-testid=reader-content]');
  const vp = content.parentElement;
  const vpRect = vp.getBoundingClientRect();
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (!node.data.trim()) continue;
    const r = document.createRange();
    r.selectNodeContents(node);
    for (const rect of r.getClientRects()) {
      if (rect.width > 0 && rect.left >= vpRect.left - 2 && rect.left < vpRect.right) {
        return node.data.trim().slice(0, 60);
      }
    }
  }
  return null;
};

// --- pass 1: big window, read to page 4 ---
const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 820 } });
const p1 = await ctx1.newPage();
p1.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await p1.goto(BASE, { waitUntil: 'networkidle' });
await p1.getByTestId('lib-header').waitFor({ timeout: 8000 });
const [chooser] = await Promise.all([p1.waitForEvent('filechooser'), p1.getByTestId('import-btn').click()]);
await chooser.setFiles(EPUB);
await p1.getByTestId('book').first().waitFor({ timeout: 10000 });
await p1.getByTestId('book').first().click();
await p1.getByTestId('reader-content').waitFor({ timeout: 10000 });
await p1.waitForTimeout(900);
for (let i = 0; i < 3; i++) { await p1.keyboard.press('ArrowRight'); await p1.waitForTimeout(350); }
await p1.waitForTimeout(800); // let the debounced save (400ms) run
console.log('pass1 loc:', await p1.getByTestId('loc-label').textContent());
const textBefore = await p1.evaluate(firstVisibleText);
console.log('pass1 first visible text:', JSON.stringify(textBefore));

// --- pass 2: reload in a much smaller window (same context = same IndexedDB)
// → completely different pagination; must restore to the same text ---
const p2 = p1;
await p2.goto('about:blank');
await p2.setViewportSize({ width: 700, height: 560 });
await p2.goto(BASE, { waitUntil: 'networkidle' });
await p2.getByTestId('book').first().waitFor({ timeout: 8000 });
await p2.getByTestId('book').first().click();
await p2.getByTestId('reader-content').waitFor({ timeout: 10000 });
await p2.waitForTimeout(1100);
console.log('pass2 loc:', await p2.getByTestId('loc-label').textContent());
const textAfter = await p2.evaluate(firstVisibleText);
console.log('pass2 first visible text:', JSON.stringify(textAfter));

const ok = textBefore && textAfter && textAfter.startsWith(textBefore.slice(0, 20));
console.log(ok ? 'OFFSET RESTORE: OK' : 'OFFSET RESTORE: FAIL');

// --- pass 3: switch to scroll mode — same text should stay in view ---
await p2.mouse.move(350, 32);
await p2.getByTestId('mode-btn').click();
await p2.waitForTimeout(900);
const scrollHasText = await p2.evaluate((needle) => {
  const vp = document.querySelector('[data-testid=scroll-viewport]');
  const col = vp.firstElementChild;
  const idx = (col.textContent || '').indexOf(needle);
  if (idx === -1) return 'text-not-in-section';
  // is the scroll position near that text?
  const walker = document.createTreeWalker(col, NodeFilter.SHOW_TEXT);
  let acc = 0, node;
  while ((node = walker.nextNode())) {
    if (acc + node.data.length > idx) {
      const r = document.createRange();
      r.setStart(node, idx - acc); r.setEnd(node, idx - acc + 1);
      const y = r.getBoundingClientRect().top - vp.getBoundingClientRect().top;
      return y > -40 && y < vp.clientHeight ? 'visible' : 'off-screen y=' + Math.round(y);
    }
    acc += node.data.length;
  }
  return 'walk-failed';
}, textBefore.slice(0, 20));
console.log('MODE SWITCH keeps position:', scrollHasText);

console.log('\nERRORS:', errors.length);
errors.forEach((e) => console.log('  ' + e));
await browser.close();
process.exit(errors.length || !ok || scrollHasText !== 'visible' ? 1 : 0);
