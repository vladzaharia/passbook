import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Buddy } from '../../ui/art/index.ts';
import { sleep } from './sleep.tsx';

const css = readFileSync(join(__dirname, 'sleep.css'), 'utf8');

describe('the sleep pose', () => {
  it('renders the repo Buddy asleep, with lids and Zs', () => {
    const { container } = render(<Buddy {...sleep} size="lg" />);
    const el = container.querySelector('.wl-buddy');
    expect(el?.getAttribute('data-pose')).toBe('sleep');
    expect(container.querySelector('[data-part="eyes"]')).not.toBeNull();
    expect(container.querySelector('[data-k="lids"]')).not.toBeNull();
    expect(container.querySelector('[data-k="zz"]')).not.toBeNull();
  });
  it('breathes only inside no-preference, on transform and opacity', () => {
    const outside = css
      .replace(/@keyframes[\s\S]*?\n\}\n/g, '')
      .replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*$/, '');
    expect(outside).not.toMatch(/animation/);
    const keys = [...css.matchAll(/@keyframes[\s\S]*?\n\}\n/g)].join('');
    expect(keys).not.toMatch(/\b(top|left|width|height|margin)\b/);
    expect(css).toMatch(/wl-b-breathe 4\.8s/);
  });
  it('loads with the scanner beats', () => {
    expect(readFileSync(join(__dirname, 'beats.css'), 'utf8')).toContain('sleep.css');
  });
});
