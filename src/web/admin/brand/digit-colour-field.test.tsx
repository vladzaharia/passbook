import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { digitColourOn } from './digit-colour.ts';
import { DigitColourField } from './digit-colour-field.tsx';

function Host({ start = '', canEdit = true }: { start?: string; canEdit?: boolean }) {
  const [value, set] = useState(start);
  return <DigitColourField value={value} canEdit={canEdit} onChange={set} />;
}
const digit = (theme: 'light' | 'dark') =>
  screen.getByTestId(`digit-sample-${theme}`).querySelectorAll('span')[1] as HTMLElement;
const letter = (theme: 'light' | 'dark') =>
  screen.getByTestId(`digit-sample-${theme}`).querySelectorAll('span')[0] as HTMLElement;

describe('digitColourOn', () => {
  it('uses the default when unset, the org colour at 4.5:1, else ink', () => {
    expect(digitColourOn('light', '')).toEqual({ colour: '#0076C3', faint: false });
    expect(digitColourOn('dark', '')).toEqual({ colour: '#85C4FF', faint: false });
    expect(digitColourOn('light', '#003366').faint).toBe(false);
    expect(digitColourOn('light', '#ffff00').faint).toBe(true);
    expect(digitColourOn('dark', '#003366').faint).toBe(true);
  });
});

describe('DigitColourField', () => {
  it('shows the default on both themes with no warning', () => {
    render(<Host />);
    expect(digit('light').style.color).toBe('rgb(0, 118, 195)');
    expect(digit('dark').style.color).toBe('rgb(133, 196, 255)');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use default' })).toBeNull();
  });

  it('falls back to ink on the light swatch only, with one line', () => {
    render(<Host start="#ffff00" />);
    expect(digit('light').style.color).toBe(letter('light').style.color);
    expect(digit('dark').style.color).toBe('rgb(255, 255, 0)');
    expect(screen.getByRole('status').textContent).toBe('Too low contrast on light; shown in ink.');
  });

  it('falls back to ink on the dark swatch only', () => {
    render(<Host start="#003366" />);
    expect(digit('dark').style.color).toBe(letter('dark').style.color);
    expect(digit('light').style.color).toBe('rgb(0, 51, 102)');
    expect(screen.getByRole('status').textContent).toBe('Too low contrast on dark; shown in ink.');
  });

  it('sets a colour by typing and resets with Use default', () => {
    render(<Host />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '#003366' } });
    expect(digit('light').style.color).toBe('rgb(0, 51, 102)');
    fireEvent.click(screen.getByRole('button', { name: 'Use default' }));
    expect(digit('light').style.color).toBe('rgb(0, 118, 195)');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('is read-only without edit access', () => {
    render(<Host start="#003366" canEdit={false} />);
    expect(screen.queryByRole('button', { name: 'Use default' })).toBeNull();
  });
});
