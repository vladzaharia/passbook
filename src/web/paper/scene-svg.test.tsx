import { render, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Scene, SceneItem } from '../../passkit/print/scene.ts';
import type { PaperDrawing } from './drawing.ts';
import { PRINT_FONT_CSS } from './scene-fonts.ts';
import { SceneSvg } from './scene-svg.tsx';

const drawing: PaperDrawing = {
  kind: 'qr',
  viewBox: '-4 -4 33 33',
  paths: [{ d: 'M0 0L7 0L7 7L0 7Z' }],
  symbol: 25,
  whole: 33,
  modules: 25,
  quiet: 4,
};

function scene(items: SceneItem<PaperDrawing>[]): Scene<PaperDrawing> {
  return { lossy: false, pages: [{ wMm: 85.6, hMm: 54, face: 'front', items }] };
}

function draw(items: SceneItem<PaperDrawing>[], images = {}) {
  const { container } = render(<SceneSvg scene={scene(items)} images={images} label="Print" />);
  return container.querySelector('svg') as SVGSVGElement;
}

describe('SceneSvg', () => {
  it('sizes the svg in mm from the page', () => {
    const svg = draw([]);
    expect(svg.getAttribute('viewBox')).toBe('0 0 85.6 54');
    expect(svg.getAttribute('width')).toBe('85.6mm');
    expect(svg.getAttribute('height')).toBe('54mm');
  });

  it('draws a rect with radius and stroke', () => {
    const r = draw([
      {
        type: 'rect',
        x: 1,
        y: 2,
        w: 30,
        h: 10,
        fill: '#123456',
        radius: 2,
        stroke: { width: 0.4, role: '#000' },
      },
    ]).querySelector('rect');
    expect(r?.getAttribute('x')).toBe('1');
    expect(r?.getAttribute('y')).toBe('2');
    expect(r?.getAttribute('width')).toBe('30');
    expect(r?.getAttribute('height')).toBe('10');
    expect(r?.getAttribute('rx')).toBe('2');
    expect(r?.getAttribute('fill')).toBe('#123456');
    expect(r?.getAttribute('stroke')).toBe('#000');
    expect(r?.getAttribute('stroke-width')).toBe('0.4');
  });

  it('fills a rect with a two-stop gradient', () => {
    const svg = draw([
      { type: 'rect', x: 0, y: 0, w: 10, h: 10, fill: { from: '#f00', to: '#00f', angle: 90 } },
    ]);
    const g = svg.querySelector('linearGradient');
    expect(svg.querySelector('rect')?.getAttribute('fill')).toBe(`url(#${g?.id})`);
    expect([...svg.querySelectorAll('stop')].map((s) => s.getAttribute('stop-color'))).toEqual([
      '#f00',
      '#00f',
    ]);
    expect(Number(g?.getAttribute('x1'))).toBeCloseTo(0);
    expect(Number(g?.getAttribute('x2'))).toBeCloseTo(1);
    expect(Number(g?.getAttribute('y1'))).toBeCloseTo(0.5);
  });

  it('draws a path in its box frame', () => {
    const p = draw([
      {
        type: 'path',
        x: 5,
        y: 6,
        w: 10,
        h: 10,
        d: 'M0 0L10 10',
        fill: '#0f0',
        stroke: { width: 0.2, role: '#111' },
      },
    ]).querySelector('path');
    expect(p?.getAttribute('d')).toBe('M0 0L10 10');
    expect(p?.getAttribute('transform')).toBe('translate(5 6)');
    expect(p?.getAttribute('fill')).toBe('#0f0');
    expect(p?.getAttribute('stroke')).toBe('#111');
    expect(p?.getAttribute('stroke-width')).toBe('0.2');
  });

  it('draws an image from the resolved ref, with fit, opacity, fade and greyscale', () => {
    const svg = draw(
      [
        {
          type: 'image',
          x: 1,
          y: 2,
          w: 20,
          h: 10,
          ref: 'art',
          fit: 'cover',
          focal: { x: 0.1, y: 0.9 },
          opacity: 0.5,
          fade: 'bottom',
          greyscale: true,
        },
      ],
      { art: 'data:image/png;base64,AA' },
    );
    const img = svg.querySelector('image');
    expect(img?.getAttribute('href')).toBe('data:image/png;base64,AA');
    expect(img?.getAttribute('width')).toBe('20');
    expect(img?.getAttribute('preserveAspectRatio')).toBe('xMinYMax slice');
    expect(img?.getAttribute('opacity')).toBe('0.5');
    expect(img?.getAttribute('filter')).toMatch(/^url\(#/);
    expect(img?.getAttribute('mask')).toMatch(/^url\(#/);
    expect(svg.querySelector('feColorMatrix')).not.toBeNull();
  });

  it('fades towards the named edge', () => {
    const vec = (fade: 'top' | 'bottom' | 'left' | 'right') => {
      const svg = draw(
        [{ type: 'image', x: 0, y: 0, w: 10, h: 10, ref: 'a', fit: 'contain', fade }],
        { a: 'data:image/png;base64,AA' },
      );
      const g = svg.querySelector('linearGradient');
      const stops = [...svg.querySelectorAll('stop')].map((s) => s.getAttribute('stop-color'));
      expect(stops).toEqual(['#fff', '#000']);
      return ['x1', 'y1', 'x2', 'y2'].map((a) => g?.getAttribute(a));
    };
    expect(vec('bottom')).toEqual(['0', '0', '0', '1']);
    expect(vec('top')).toEqual(['0', '1', '0', '0']);
    expect(vec('left')).toEqual(['1', '0', '0', '0']);
    expect(vec('right')).toEqual(['0', '0', '1', '0']);
  });

  it('crops a cover image at the exact focal fraction once its size is known', async () => {
    class Img {
      naturalWidth = 400;
      naturalHeight = 100;
      onload: (() => void) | undefined;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', Img);
    const svg = draw(
      [
        {
          type: 'image',
          x: 1,
          y: 2,
          w: 20,
          h: 10,
          ref: 'a',
          fit: 'cover',
          focal: { x: 0.22, y: 0.5 },
        },
      ],
      { a: 'data:image/png;base64,AA' },
    );
    await waitFor(() => expect(svg.querySelector('svg image')).not.toBeNull());
    const img = svg.querySelector('svg image');
    // scale 0.1: 40 x 10 mm, so x = (20 - 40) * 0.22
    expect(Number(img?.getAttribute('x'))).toBeCloseTo(-4.4, 5);
    expect(img?.getAttribute('width')).toBe('40');
    vi.unstubAllGlobals();
  });

  it('skips an image with no resolved ref', () => {
    expect(
      draw([{ type: 'image', x: 0, y: 0, w: 1, h: 1, ref: 'none', fit: 'contain' }]).querySelector(
        'image',
      ),
    ).toBeNull();
  });

  it('pins a text line to its measured width, one tspan per run', () => {
    const t = draw([
      {
        type: 'text',
        x: 4,
        baseline: 12,
        width: 33.3,
        size: 3.5,
        color: '#222',
        letterSpacing: 0.1,
        runs: [
          { text: 'Hello ', face: 'Rubik-Bold' },
          { text: '?', face: 'NotoSans-Regular' },
        ],
      },
    ]).querySelector('text');
    expect(t?.getAttribute('x')).toBe('4');
    expect(t?.getAttribute('y')).toBe('12');
    expect(t?.getAttribute('textLength')).toBe('33.3');
    expect(t?.getAttribute('lengthAdjust')).toBe('spacing');
    expect(t?.getAttribute('font-size')).toBe('3.5');
    expect(t?.getAttribute('fill')).toBe('#222');
    expect(t?.getAttribute('letter-spacing')).toBe('0.1');
    const spans = t?.querySelectorAll('tspan') ?? [];
    expect(spans[0]?.getAttribute('font-weight')).toBe('700');
    expect(spans[0]?.getAttribute('font-family')).toContain('Rubik');
    expect(spans[1]?.getAttribute('font-family')).toContain('Noto Sans');
    expect(t?.textContent).toBe('Hello ?');
  });

  it('draws a code box with its role and white ground', () => {
    const c = draw([
      { type: 'code', x: 3, y: 4, w: 20, h: 20, drawing, module: 0.6, role: 'second' },
    ]).querySelector('svg svg');
    expect(c?.getAttribute('x')).toBe('3');
    expect(c?.getAttribute('width')).toBe('20');
    expect(c?.getAttribute('viewBox')).toBe('-4 -4 33 33');
    expect(c?.getAttribute('data-code-role')).toBe('second');
    expect(c?.querySelector('rect')?.getAttribute('fill')).toBe('#fff');
    expect(c?.querySelector('path')?.getAttribute('fill')).toBe('#000');
  });

  it('draws a dashed line', () => {
    const l = draw([
      { type: 'line', x1: 1, y1: 2, x2: 3, y2: 4, color: '#999', width: 0.3, dash: [1, 0.5] },
    ]).querySelector('line');
    expect(l?.getAttribute('x2')).toBe('3');
    expect(l?.getAttribute('stroke')).toBe('#999');
    expect(l?.getAttribute('stroke-width')).toBe('0.3');
    expect(l?.getAttribute('stroke-dasharray')).toBe('1 0.5');
  });

  it('clips children to a rounded box', () => {
    const svg = draw([
      {
        type: 'clip',
        x: 1,
        y: 2,
        w: 10,
        h: 8,
        radius: 1,
        items: [{ type: 'rect', x: 0, y: 0, w: 99, h: 99, fill: '#abc' }],
      },
    ]);
    const cp = svg.querySelector('clipPath');
    expect(cp?.querySelector('rect')?.getAttribute('rx')).toBe('1');
    expect(cp?.querySelector('rect')?.getAttribute('width')).toBe('10');
    const g = svg.querySelector('g');
    expect(g?.getAttribute('clip-path')).toBe(`url(#${cp?.id})`);
    expect(g?.querySelector('rect')?.getAttribute('fill')).toBe('#abc');
  });

  it('translates and rotates a group', () => {
    const g = draw([
      {
        type: 'group',
        x: 10,
        y: 20,
        rotate: 90,
        items: [{ type: 'rect', x: 0, y: 0, w: 2, h: 2, fill: '#000' }],
      },
    ]).querySelector('g');
    expect(g?.getAttribute('transform')).toBe('translate(10 20) rotate(90)');
  });

  it('draws a repeat group as one def used n times', () => {
    const svg = draw([
      {
        type: 'group',
        x: 0,
        y: 0,
        repeat: { n: 3, dx: 5, dy: 1 },
        items: [{ type: 'rect', x: 0, y: 0, w: 2, h: 2, fill: '#000' }],
      },
    ]);
    const def = svg.querySelector('defs g');
    const uses = [...svg.querySelectorAll('use')];
    expect(uses).toHaveLength(3);
    expect(uses.map((u) => u.getAttribute('href'))).toEqual(Array(3).fill(`#${def?.id}`));
    expect(uses.map((u) => u.getAttribute('transform'))).toEqual([
      null,
      'translate(5 1)',
      'translate(10 2)',
    ]);
    expect(svg.querySelectorAll('rect')).toHaveLength(1);
  });

  it('renders on the server with no window, with fonts only when embedded', () => {
    const items: SceneItem<PaperDrawing>[] = [
      {
        type: 'text',
        x: 1,
        baseline: 5,
        width: 10,
        size: 3,
        color: '#000',
        letterSpacing: 0,
        runs: [{ text: 'Hi', face: 'Rubik-Regular' }],
      },
    ];
    const html = renderToString(<SceneSvg scene={scene(items)} label="Print" />);
    expect(html).toContain('textLength="10"');
    expect(html).not.toContain('@font-face');
    const embedded = renderToString(<SceneSvg scene={scene(items)} embedFonts label="Print" />);
    expect(embedded).toContain('@font-face');
    expect(embedded).toContain('/fonts/pdf/Rubik-Regular.ttf');
  });

  it('declares a print face for every file the PDF embeds, kerning off', () => {
    for (const f of [
      'Rubik-Regular',
      'Rubik-Medium',
      'Rubik-SemiBold',
      'Rubik-Bold',
      'JetBrainsMono-Bold',
      'NotoSans-Regular',
      'NotoSans-Bold',
    ]) {
      expect(PRINT_FONT_CSS).toContain(`/fonts/pdf/${f}.ttf`);
    }
    expect(PRINT_FONT_CSS).toContain('font-kerning:none');
  });
});
