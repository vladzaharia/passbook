import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { passCodeTextHtml } from '../../worker/ssr/pass-code-text.tsx';
import { PassCodeText } from './pass-code-text.tsx';

const text = (c: HTMLElement) => c.querySelector('.pb-code')?.textContent;

it('draws two groups of four, digits marked and letters not', () => {
  const { container } = render(<PassCodeText code="X7H5X9JF" />);
  expect(container.querySelectorAll('.pb-code > span')).toHaveLength(2);
  expect(text(container)).toBe('X7H5X9JF');
  expect([...container.querySelectorAll('.pb-code-digit')].map((e) => e.textContent)).toEqual([
    '7',
    '5',
    '9',
  ]);
  expect(container.querySelector('[style]')).toBeNull();
});

it('uses an org colour that reads on the surface', () => {
  const { container } = render(
    <PassCodeText code="X7H5X9JF" digitColour="#006EDC" surface="#ffffff" />,
  );
  expect(
    container.querySelector<HTMLElement>('.pb-code')?.style.getPropertyValue('--pb-code-digit'),
  ).toBe('#006EDC');
});

it('drops an org colour under 4.5:1: the digits take the ink', () => {
  const { container } = render(
    <PassCodeText code="X7H5X9JF" digitColour="#FFE066" surface="#ffffff" />,
  );
  expect(container.querySelector('.pb-code-digit')).toBeNull();
  expect(container.querySelector('[style]')).toBeNull();
});

it('draws nothing for text that is not a pass code', () => {
  const { container } = render(<PassCodeText code="MEMBER-0001" />);
  expect(container.innerHTML).toBe('');
});

it('the server markup is the same, with classes and no style attribute', () => {
  const html = passCodeTextHtml('X7H5X9JF');
  expect(html).toContain('class="pb-code"');
  expect(html).not.toMatch(/\sstyle=/);
  expect(html.replace(/<[^>]+>/g, '')).toBe('X7H5X9JF');
});
