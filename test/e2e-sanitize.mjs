/* Security regression test: builds a malicious EPUB in memory, imports it,
   and asserts the dangerous bits never reach the reader DOM.
   Run: npm run preview & BASE=http://localhost:8099 node test/e2e-sanitize.mjs */
import { chromium } from 'playwright';
import JSZip from 'jszip';
import fs from 'fs';
import path from 'path';
import os from 'os';

const BASE = process.env.BASE || 'http://localhost:8099';

const zip = new JSZip();
zip.file('mimetype', 'application/epub+zip');
zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
zip.file('OEBPS/content.opf', `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Livro Malicioso</dc:title><dc:creator>Mallory</dc:creator>
    <dc:identifier id="id">evil-1</dc:identifier><dc:language>pt</dc:language>
  </metadata>
  <manifest><item id="s1" href="s1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="s1"/></spine>
</package>`);
zip.file('OEBPS/s1.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>
  <p onclick="window.__pwned=1">Texto com handler inline.</p>
  <img src="x" onerror="window.__pwned=2"/>
  <iframe src="https://example.com"></iframe>
  <object data="https://example.com"></object>
  <script>window.__pwned=3;</script>
  <a href="javascript:window.__pwned=4">link js</a>
  <a href="https://example.com/fora">link externo</a>
  <p>Fim do conteúdo de teste.</p>
</body></html>`);

const buf = await zip.generateAsync({ type: 'nodebuffer' });
const epubPath = path.join(os.tmpdir(), 'evil-test.epub');
fs.writeFileSync(epubPath, buf);

const browser = await chromium.launch();
const page = await (await browser.newContext()).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.getByTestId('lib-header').waitFor({ timeout: 8000 });
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import-btn').click()]);
await chooser.setFiles(epubPath);
await page.getByTestId('book').first().waitFor({ timeout: 10000 });
await page.getByTestId('book').first().click();
await page.getByTestId('reader-content').waitFor({ timeout: 10000 });
await page.waitForTimeout(900);

const report = await page.evaluate(() => {
  const c = document.querySelector('[data-testid=reader-content]');
  const ext = c.querySelector('a[href^="https"]');
  return {
    pwned: window.__pwned ?? null,
    iframes: c.querySelectorAll('iframe').length,
    objects: c.querySelectorAll('object').length,
    scripts: c.querySelectorAll('script').length,
    onAttrs: c.querySelectorAll('[onclick],[onerror],[onload]').length,
    jsHref: c.querySelectorAll('a[href^="javascript"]').length,
    extTarget: ext && ext.getAttribute('target'),
    extRel: ext && ext.getAttribute('rel'),
    text: (c.textContent || '').includes('Fim do conteúdo de teste'),
  };
});
// trigger the onclick paths just in case
await page.locator('[data-testid=reader-content] p').first().click();
await page.waitForTimeout(200);
const pwnedAfter = await page.evaluate(() => window.__pwned ?? null);

console.log(JSON.stringify({ ...report, pwnedAfter }, null, 2));
const ok = report.pwned === null && pwnedAfter === null && !report.iframes && !report.objects
  && !report.scripts && !report.onAttrs && !report.jsHref
  && report.extTarget === '_blank' && /noopener/.test(report.extRel || '') && report.text;
console.log(ok ? 'SANITIZE: OK' : 'SANITIZE: FAIL');
await browser.close();
process.exit(ok ? 0 : 1);
