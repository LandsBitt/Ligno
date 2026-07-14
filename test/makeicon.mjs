import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The Ligno mark, sized to a full 1024 canvas (near full-bleed rounded tile).
const svg = fs.readFileSync(path.join(__dirname, '..', 'public', 'favicon.svg'), 'utf8');
const html = `<!doctype html><html><body style="margin:0">
<div id="i" style="width:1024px;height:1024px">${svg.replace('width="64" height="64"', 'width="1024" height="1024"')}</div>
</body></html>`;

const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 })).newPage();
await p.setContent(html);
await p.waitForTimeout(200);
const out = path.join(__dirname, '..', 'src-tauri', 'icons', 'source.png');
await p.locator('#i').screenshot({ path: out, omitBackground: true });
await b.close();
console.log('wrote', out);
