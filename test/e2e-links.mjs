/* Regression test for internal links, footnote popups, TOC anchors and
   weighted progress. Builds a purpose-made EPUB in memory:
   - section 1: a noteref link to a short footnote in section 2, and a long
     "continue reading" link into the middle of section 2
   - TOC (EPUB3 nav) with a chapter that starts mid-file (#cap2b)
   Run: npm run preview & BASE=http://localhost:8099 node test/e2e-links.mjs */
import { chromium } from 'playwright';
import JSZip from 'jszip';
import fs from 'fs';
import path from 'path';
import os from 'os';

const BASE = process.env.BASE || 'http://localhost:8099';

const para = (n, extra = '') => `<p${extra}>Parágrafo ${n}. ${'Texto corrido para dar volume à seção e criar várias páginas no leitor. '.repeat(6)}</p>`;
const manyParas = (from, to, prefix = '') => Array.from({ length: to - from + 1 }, (_, i) => para(prefix + (from + i))).join('\n');

const zip = new JSZip();
zip.file('mimetype', 'application/epub+zip');
zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
zip.file('OEBPS/content.opf', `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Livro com Notas</dc:title><dc:creator>Teste</dc:creator>
    <dc:identifier id="id">notes-1</dc:identifier><dc:language>pt</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="s1" href="s1.xhtml" media-type="application/xhtml+xml"/>
    <item id="s2" href="s2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="s1"/><itemref idref="s2"/></spine>
</package>`);
zip.file('OEBPS/nav.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>nav</title></head><body>
<nav epub:type="toc"><ol>
  <li><a href="s1.xhtml">Capítulo 1</a></li>
  <li><a href="s2.xhtml">Capítulo 2</a></li>
  <li><a href="s2.xhtml#cap2b">Capítulo 2B (meio do arquivo)</a></li>
</ol></nav></body></html>`);
zip.file('OEBPS/s1.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>c1</title></head><body>
  <h1>Capítulo 1</h1>
  <p>Uma afirmação com nota<a href="s2.xhtml#nota1" epub:type="noteref" id="ref1">[1]</a> no meio do texto.</p>
  ${manyParas(1, 8)}
</body></html>`);
zip.file('OEBPS/s2.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>c2</title></head><body>
  <h1>Capítulo 2</h1>
  ${manyParas(1, 14, '2.')}
  <h2 id="cap2b">Capítulo 2B começa aqui</h2>
  ${manyParas(15, 22, '2.')}
  <aside epub:type="footnote" id="nota1"><p>Esta é a nota de rodapé número um, curta e objetiva.</p></aside>
</body></html>`);

const buf = await zip.generateAsync({ type: 'nodebuffer' });
const epubPath = path.join(os.tmpdir(), 'notes-test.epub');
fs.writeFileSync(epubPath, buf);

const errors = [];
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1100, height: 760 } })).newPage();
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.getByTestId('lib-header').waitFor({ timeout: 8000 });
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import-btn').click()]);
await chooser.setFiles(epubPath);
await page.getByTestId('book').first().waitFor({ timeout: 10000 });
await page.getByTestId('book').first().click();
await page.getByTestId('reader-content').waitFor({ timeout: 10000 });
await page.waitForTimeout(1000);

// 1. Footnote link → popup with the note text (no navigation)
await page.locator('[data-testid=reader-content] a[data-internal]').first().click();
await page.getByTestId('footnote-pop').waitFor({ timeout: 5000 });
const noteText = await page.getByTestId('footnote-pop').textContent();
const notePopupOk = /nota de rodapé número um/.test(noteText || '');
const stillSection1 = /Página \d+ de/.test(await page.getByTestId('loc-label').textContent());
console.log('footnote popup:', notePopupOk ? 'OK' : 'FAIL — ' + noteText);

// 2. "Ir até a nota" → navigates to section 2, note on screen
await page.locator('[data-testid=footnote-pop] button:has-text("Ir até a nota")').click();
await page.waitForTimeout(800);
const noteVisible = await page.evaluate(() => {
  const el = document.querySelector('[data-testid=reader-content] [id="nota1"]');
  if (!el) return 'missing';
  const vp = el.closest('[data-testid=reader-content]').parentElement.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return r.left >= vp.left - 2 && r.left < vp.right ? 'visible' : 'off-page';
});
console.log('go-to-note lands on target:', noteVisible);

// 3. TOC entry with #fragment → lands mid-file (page > 1)
await page.mouse.move(200, 32);
await page.getByTestId('toc-btn').click();
await page.getByTestId('toc-item').nth(2).waitFor({ timeout: 5000 });
await page.getByTestId('toc-item').nth(2).click(); // "Capítulo 2B"
await page.waitForTimeout(800);
const loc = await page.getByTestId('loc-label').textContent();
const pageNum = Number((loc.match(/Página (\d+)/) || [])[1] || 0);
const anchorVisible = await page.evaluate(() => {
  const el = document.querySelector('[data-testid=reader-content] #cap2b');
  if (!el) return false;
  const vp = el.closest('[data-testid=reader-content]').parentElement.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return r.left >= vp.left - 2 && r.left < vp.right;
});
console.log(`toc anchor jump: ${loc} | anchor visible: ${anchorVisible} | page>1: ${pageNum > 1}`);

// 4. Weighted progress: section 1 (small) read fully should be well under
//    50% of the book (section 2 is much bigger)
await page.waitForTimeout(600);
const pct = Number((await page.getByTestId('prog-pct').textContent()).replace('%', ''));
console.log('progress at cap2b:', pct + '%', '| time label present:', /restantes/.test(await page.locator('footer').textContent()));

// 5. Furthest progress: READ (page turns) past cap2b — jumps alone must not
//    advance furthest — then jump BACK to chapter 1; the library must keep
//    showing how far we actually read, not the reread position.
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(450);
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(900);            // debounced save
await page.mouse.move(200, 32);
await page.getByTestId('toc-btn').click();
await page.getByTestId('toc-item').first().waitFor({ timeout: 5000 });
await page.getByTestId('toc-item').first().click();   // Capítulo 1 (start)
await page.waitForTimeout(800);                        // debounced save
await page.locator('button:has-text("Biblioteca")').click();
await page.getByTestId('book-status').first().waitFor({ timeout: 8000 });
const statusTxt = await page.getByTestId('book-status').first().textContent();
const libPct = Number((statusTxt.match(/(\d+)%/) || [])[1] || 0);
const furthestOk = /Concluído/.test(statusTxt) || libPct >= pct - 3;
console.log(`furthest kept after rereading: "${statusTxt}" (>= ${pct - 3}% ou Concluído): ${furthestOk}`);

const ok = notePopupOk && stillSection1 && noteVisible === 'visible' && pageNum > 1 && anchorVisible && pct > 30 && pct < 95 && furthestOk;
console.log('\nERRORS:', errors.length);
errors.forEach((e) => console.log('  ' + e));
console.log(ok ? 'LINKS/NOTES/ANCHORS: OK' : 'LINKS/NOTES/ANCHORS: FAIL');
await browser.close();
process.exit(ok && !errors.length ? 0 : 1);
