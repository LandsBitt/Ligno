/* Renders public/favicon.svg into the PWA PNG icons (public/).
   Same playwright technique as makeicon.mjs (Tauri icons).
   Run: node test/make-pwa-icons.mjs */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const svg = fs.readFileSync(path.join(__dirname, '..', 'public', 'favicon.svg'), 'utf8');
const pub = (f) => path.join(__dirname, '..', 'public', f);

const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 1200, height: 1200 }, deviceScaleFactor: 1 })).newPage();

async function shot(size, out, { bleed = false } = {}) {
  // bleed: scale so the 60/64 rounded tile fills the whole canvas (maskable —
  // the OS applies its own mask, so no transparent margin is allowed).
  const scale = bleed ? size * (64 / 60) : size;
  const offset = bleed ? -(scale - size) / 2 : 0;
  const html = `<!doctype html><html><body style="margin:0">
    <div id="i" style="width:${size}px;height:${size}px;overflow:hidden;position:relative">
      <div style="position:absolute;left:${offset}px;top:${offset}px">
        ${svg.replace('width="64" height="64"', `width="${scale}" height="${scale}"`)}
      </div>
    </div></body></html>`;
  await page.setContent(html);
  await page.waitForTimeout(120);
  await page.locator('#i').screenshot({ path: out, omitBackground: !bleed });
  console.log('wrote', out);
}

await shot(192, pub('pwa-192.png'));
await shot(512, pub('pwa-512.png'));
await shot(512, pub('maskable-512.png'), { bleed: true });
await shot(180, pub('apple-touch-icon.png'), { bleed: true });
await b.close();
