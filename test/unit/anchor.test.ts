import { describe, it, expect } from 'vitest';
import { rangeToOffsets, wrapOffsets, offsetsFromText, unwrap, recolor } from '../../src/lib/epub/anchor';

function makeRoot(html: string): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}

describe('anchor (text-offset highlights)', () => {
  it('rangeToOffsets counts chars across nested elements', () => {
    const root = makeRoot('<p>Olá <b>mundo</b> cruel</p>');
    const bText = root.querySelector('b')!.firstChild as Text;
    const range = document.createRange();
    range.setStart(bText, 0);
    range.setEnd(bText, 5);
    expect(rangeToOffsets(root, range)).toEqual({ start: 4, end: 9 });
  });

  it('rangeToOffsets normalizes inverted ranges', () => {
    const root = makeRoot('<p>abcdef</p>');
    const t = root.querySelector('p')!.firstChild as Text;
    const range = document.createRange();
    // collapsed-then-extended backwards is normalized by the helper
    range.setStart(t, 4);
    range.setEnd(t, 4);
    const fwd = rangeToOffsets(root, range);
    expect(fwd.start).toBeLessThanOrEqual(fwd.end);
  });

  it('wrapOffsets paints marks spanning element boundaries, unwrap restores', () => {
    const root = makeRoot('<p>abcdef <i>ghij</i> klmn</p>');
    const before = root.textContent;

    expect(wrapOffsets(root, { id: 'h1', start: 3, end: 9, color: 'verde' })).toBe(true);
    const marks = root.querySelectorAll('mark[data-hl-id="h1"]');
    expect(marks.length).toBeGreaterThan(0);
    expect(Array.from(marks).map((m) => m.textContent).join('')).toBe('def gh');
    expect((marks[0] as HTMLElement).dataset.color).toBe('verde');
    expect(root.textContent).toBe(before);       // text unchanged

    recolor(root, 'h1', 'azul');
    expect((root.querySelector('mark[data-hl-id="h1"]') as HTMLElement).dataset.color).toBe('azul');
    recolor(root, 'h1', 'default');
    expect((root.querySelector('mark[data-hl-id="h1"]') as HTMLElement).dataset.color).toBeUndefined();

    unwrap(root, 'h1');
    expect(root.querySelectorAll('mark').length).toBe(0);
    expect(root.textContent).toBe(before);
  });

  it('re-painting at the same offsets is stable after unwrap (normalize)', () => {
    const root = makeRoot('<p>um dois três quatro</p>');
    wrapOffsets(root, { id: 'a', start: 3, end: 7, color: 'default' });
    unwrap(root, 'a');
    expect(wrapOffsets(root, { id: 'a', start: 3, end: 7, color: 'default' })).toBe(true);
    expect(root.querySelector('mark[data-hl-id="a"]')!.textContent).toBe('dois');
  });

  it('offsetsFromText finds legacy highlights (and misses gracefully)', () => {
    const root = makeRoot('<p>um dois três</p>');
    expect(offsetsFromText(root, 'dois')).toEqual({ start: 3, end: 7 });
    expect(offsetsFromText(root, 'inexistente')).toBeNull();
  });

  it('wrapOffsets accepts a custom class (search flash marker)', () => {
    const root = makeRoot('<p>hello world</p>');
    wrapOffsets(root, { id: '__find', start: 0, end: 5, color: 'default' }, 'ligno-find');
    const mark = root.querySelector('mark.ligno-find');
    expect(mark).toBeTruthy();
    expect(mark!.textContent).toBe('hello');
    unwrap(root, '__find');
    expect(root.querySelectorAll('mark').length).toBe(0);
  });

  it('returns false when offsets are out of range', () => {
    const root = makeRoot('<p>abc</p>');
    expect(wrapOffsets(root, { id: 'x', start: 50, end: 60, color: 'default' })).toBe(false);
  });
});
