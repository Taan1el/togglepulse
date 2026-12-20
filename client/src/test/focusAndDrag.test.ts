import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), 'src');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const source = walk(root).filter((file) => !/\.test\.tsx?$/.test(file));

describe('focus is never hidden behind fixed or sticky page furniture', () => {
  it('limits sticky and fixed positioning to the detail drawer and modal backdrops, or sets scroll-padding', () => {
    const css = source.filter((file) => file.endsWith('.css')).map((file) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*position:\s*(?:sticky|fixed)[^{}]*)\}/g)];
    const selectors = rules.map((rule) => rule[1].trim().split(/\s+/).join(' ')).sort();
    // The drawer is a column of its own beside the matrix and is static below 1100px; a backdrop holds the focus inside a dialog.
    // A new sticky header, demo bar or toast would cover focused controls, so it needs scroll-padding on the page first.
    const known = ['.drawer', '.modal-backdrop'];
    const added = selectors.filter((selector) => !known.includes(selector));
    if (added.length) expect(css).toMatch(/scroll-padding(?:-top|-bottom|-block)?\s*:/);
    expect(selectors.filter((selector) => known.includes(selector))).toEqual(known);
    expect(css).toMatch(/@media \(max-width: 1100px\)\s*\{[^}]*\{[^}]*\}\s*\.drawer \{ position: static/);
  });
});

describe('nothing in the interface depends on dragging', () => {
  it('has no drag handlers or draggable elements, so every action is a click, key press or form control', () => {
    const hits = source.filter((file) => /\.(tsx?|css)$/.test(file))
      .filter((file) => /draggable|onDrag\w*|onDrop|dragstart|pointermove|setPointerCapture|dnd-kit|react-dnd/i.test(readFileSync(file, 'utf8')));
    expect(hits).toEqual([]);
  });
});
