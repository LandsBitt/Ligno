import { describe, it, expect, beforeAll } from 'vitest';
import JSZip from 'jszip';
import { EpubBook } from '../../src/lib/epub/parser';

/** In-memory EPUB with the tricky bits: nav with fragment, footnote,
 *  malicious content, external/internal links, image. */
async function buildEpub(): Promise<Blob> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Livro de Teste</dc:title><dc:creator>Autora X</dc:creator>
    <dc:identifier id="id">urn:uuid:teste-123</dc:identifier>
    <dc:language>pt</dc:language><dc:publisher>Editora Y</dc:publisher>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="s1" href="text/s1.xhtml" media-type="application/xhtml+xml"/>
    <item id="s2" href="text/s2.xhtml" media-type="application/xhtml+xml"/>
    <item id="img1" href="img/fig.png" media-type="image/png"/>
  </manifest>
  <spine><itemref idref="s1"/><itemref idref="s2"/></spine>
</package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>nav</title></head><body>
<nav epub:type="toc"><ol>
  <li><a href="text/s1.xhtml">Capítulo 1</a></li>
  <li><a href="text/s2.xhtml#meio">Capítulo 2 — meio</a></li>
</ol></nav></body></html>`);
  zip.file('OEBPS/text/s1.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>s1</title>
<style>p { color: red }</style></head><body>
  <p onclick="window.x=1" style="color:blue">Primeiro parágrafo.</p>
  <script>window.x=2;</script>
  <iframe src="https://evil.example"></iframe>
  <a href="javascript:void(0)">perigoso</a>
  <a href="https://exemplo.com/fora">externo</a>
  <a href="s2.xhtml#nota1">nota um</a>
  <a href="#local">âncora local</a>
  <img src="../img/fig.png" alt="fig"/>
</body></html>`);
  zip.file('OEBPS/text/s2.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>s2</title></head><body>
  <h1>Capítulo 2</h1>
  <p>Texto do capítulo dois com conteúdo suficiente.</p>
  <h2 id="meio">Seção do meio</h2>
  <p id="nota1">Nota de rodapé curta.</p>
</body></html>`);
  zip.file('OEBPS/img/fig.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  const buf = await zip.generateAsync({ type: 'uint8array' });
  return new Blob([buf as BlobPart], { type: 'application/epub+zip' });
}

let book: EpubBook;
beforeAll(async () => {
  book = await EpubBook.open(await buildEpub());
});

describe('EpubBook parsing', () => {
  it('reads metadata incl. identifier (used for import dedupe)', () => {
    expect(book.meta.title).toBe('Livro de Teste');
    expect(book.meta.author).toBe('Autora X');
    expect(book.meta.identifier).toBe('urn:uuid:teste-123');
    expect(book.meta.publisher).toBe('Editora Y');
  });

  it('builds the spine and resolves paths', () => {
    expect(book.spineCount).toBe(2);
    expect(book.spineIndexOf('OEBPS/text/s1.xhtml')).toBe(0);
    expect(book.spineIndexOf('OEBPS/text/s2.xhtml')).toBe(1);
    expect(book.spineIndexOf('nao/existe.xhtml')).toBeNull();
  });

  it('keeps TOC fragments (chapters starting mid-file)', () => {
    expect(book.toc.length).toBe(2);
    expect(book.toc[0]).toMatchObject({ spineIndex: 0, fragment: null });
    expect(book.toc[1]).toMatchObject({ spineIndex: 1, fragment: 'meio' });
  });
});

describe('EpubBook.loadSection sanitization', () => {
  let doc: HTMLElement;
  beforeAll(async () => {
    const { html } = await book.loadSection(0);
    doc = document.createElement('div');
    doc.innerHTML = html;
  });

  it('strips script/iframe/style and inline styles/handlers', () => {
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.querySelector('iframe')).toBeNull();
    expect(doc.querySelector('style')).toBeNull();
    expect(doc.querySelector('[onclick]')).toBeNull();
    expect(doc.querySelector('[style]')).toBeNull();
  });

  it('disarms javascript: links and hardens external ones', () => {
    expect(doc.querySelector('a[href^="javascript"]')).toBeNull();
    const ext = doc.querySelector('a[href^="https"]')!;
    expect(ext.getAttribute('target')).toBe('_blank');
    expect(ext.getAttribute('rel')).toContain('noopener');
  });

  it('converts internal links to data-internal with fragment', () => {
    const internos = Array.from(doc.querySelectorAll('a[data-internal]'))
      .map((a) => a.getAttribute('data-internal'));
    expect(internos).toContain('OEBPS/text/s2.xhtml#nota1');
    expect(internos).toContain('OEBPS/text/s1.xhtml#local');   // same-file anchor
    expect(doc.querySelector('a[data-internal][href]')).toBeNull();
  });

  it('swaps image srcs for object URLs', () => {
    expect(doc.querySelector('img')!.getAttribute('src')).toMatch(/^blob:/);
  });
});

describe('EpubBook text services', () => {
  it('sectionText matches the rendered DOM textContent (offset-compatible)', async () => {
    const { html } = await book.loadSection(1);
    const div = document.createElement('div');
    div.innerHTML = html;
    expect(await book.sectionText(1)).toBe(div.textContent);
  });

  it('fragmentText returns footnote text by element id', async () => {
    expect(await book.fragmentText('OEBPS/text/s2.xhtml', 'nota1')).toBe('Nota de rodapé curta.');
    expect(await book.fragmentText('OEBPS/text/s2.xhtml', 'nao-existe')).toBeNull();
  });

  it('sectionSizes measures every spine item (weighted progress)', async () => {
    const sizes = await book.sectionSizes();
    expect(sizes).toHaveLength(2);
    expect(sizes.every((n) => n > 0)).toBe(true);
  });
});

/** Some tools write literal "%" in hrefs instead of escaping it as %25. */
async function buildEpubWithRawPercent(): Promise<Blob> {
  const zip = new JSZip();
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Percentuais</dc:title></metadata>
  <manifest>
    <item id="s1" href="100%.xhtml" media-type="application/xhtml+xml"/>
    <item id="s2" href="cap%C3%ADtulo%202.xhtml" media-type="application/xhtml+xml"/>
    <item id="s3" href="cap%C3%ADtulo%20100%.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="s1"/><itemref idref="s2"/><itemref idref="s3"/></spine>
</package>`);
  zip.file('OEBPS/100%.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>1</title></head><body>
  <p>Cem por cento.</p><img src="50%.png" alt="fig"/><a href="100%.xhtml#topo">topo</a>
</body></html>`);
  zip.file('OEBPS/capítulo 2.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>2</title></head><body><p>Dois.</p></body></html>`);
  zip.file('OEBPS/capítulo 100%.xhtml', `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>3</title></head><body><p>Misto.</p></body></html>`);
  zip.file('OEBPS/50%.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  const buf = await zip.generateAsync({ type: 'uint8array' });
  return new Blob([buf as BlobPart], { type: 'application/epub+zip' });
}

describe('EpubBook with malformed percent-encoding in hrefs', () => {
  it('opens the book and still decodes valid hrefs', async () => {
    const b = await EpubBook.open(await buildEpubWithRawPercent());
    expect(b.spineIndexOf('OEBPS/100%.xhtml')).toBe(0);
    expect(b.spineIndexOf('OEBPS/capítulo 2.xhtml')).toBe(1);
    expect((await b.loadSection(1)).html).toContain('Dois.');
    b.close();
  });

  it('decodes valid escapes in an href that also has a raw "%"', async () => {
    const b = await EpubBook.open(await buildEpubWithRawPercent());
    expect(b.spineIndexOf('OEBPS/capítulo 100%.xhtml')).toBe(2);
    expect((await b.loadSection(2)).html).toContain('Misto.');
    b.close();
  });

  it('renders a section whose image and link contain a raw "%"', async () => {
    const b = await EpubBook.open(await buildEpubWithRawPercent());
    const div = document.createElement('div');
    div.innerHTML = (await b.loadSection(0)).html;
    expect(div.textContent).toContain('Cem por cento.');
    expect(div.querySelector('img')!.getAttribute('src')).toMatch(/^blob:/);
    expect(div.querySelector('a')!.getAttribute('data-internal')).toBe('OEBPS/100%.xhtml#topo');
    b.close();
  });
});

/** Real-world EPUBs often ship content that isn't well-formed XML. */
async function buildMalformedEpub(body: string): Promise<Blob> {
  const zip = new JSZip();
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
  zip.file('content.opf', `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Malformado</dc:title></metadata>
  <manifest><item id="s1" href="s1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="s1"/></spine>
</package>`);
  zip.file('s1.xhtml', `<?xml version="1.0"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title/></head><body>${body}</body></html>`);
  const buf = await zip.generateAsync({ type: 'uint8array' });
  return new Blob([buf as BlobPart], { type: 'application/epub+zip' });
}

describe('EpubBook with content that is not well-formed XML', () => {
  const render = async (body: string) => {
    const b = await EpubBook.open(await buildMalformedEpub(body));
    const div = document.createElement('div');
    div.innerHTML = (await b.loadSection(0)).html;
    return { b, div };
  };

  it.each([
    ['HTML entity', '<p>Início.</p><p>a&nbsp;b</p><p>Fim.</p>'],
    ['unclosed <br>', '<p>Início.<br>a</p><p>Fim.</p>'],
    ['undeclared epub: prefix', '<p epub:type="x">Início.</p><p>Fim.</p>'],
    ['Word markup and bad comment', '<p>Início.<o:p>&nbsp;</o:p></p><!-- a -- b --><p>Fim.</p>'],
  ])('keeps the whole chapter: %s', async (_name, body) => {
    const { b, div } = await render(body);
    expect(div.textContent).toContain('Início.');
    expect(div.textContent).toContain('Fim.');
    expect(await b.sectionText(0)).toBe(div.textContent);   // offsets stay valid
    b.close();
  });

  it('keeps epub:type, used to recognize footnotes', async () => {
    const { b, div } = await render('<p><a epub:type="noteref" href="#n">1</a>&nbsp;x</p>');
    expect(div.querySelector('a')!.getAttribute('epub:type')).toBe('noteref');
    b.close();
  });

  it('does not let a self-closed anchor swallow the text after it', async () => {
    const { b, div } = await render('<p><a id="n1"/>Um&nbsp;dois</p><p id="nota">Nota.</p>');
    expect(div.querySelector('#n1')!.textContent).toBe('');
    expect(await b.fragmentText('s1.xhtml', 'nota')).toBe('Nota.');
    b.close();
  });

  it('still sanitizes, including markup hidden in an attribute', async () => {
    const { b, div } = await render(`&nbsp;<p onclick="x()">a</p><script>x()</script>
      <a href="javascript:x()">b</a><noscript><p title="</noscript><img src=x onerror=x()>">c</p></noscript>`);
    expect(div.querySelector('script, [onclick], [onerror], a[href]')).toBeNull();
    // "<" must leave escaped: with scripting on, <noscript> is re-read as raw text.
    expect((await b.loadSection(0)).html).not.toContain('</noscript><img');
    b.close();
  });
});
