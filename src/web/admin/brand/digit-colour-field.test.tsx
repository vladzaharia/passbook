import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { DigitColourField } from './digit-colour-field.tsx';

function Host({ start = '', canEdit = true }: { start?: string; canEdit?: boolean }) {
  const [value, set] = useState(start);
  return <DigitColourField value={value} canEdit={canEdit} onChange={set} />;
}
const digit = (theme: 'light' | 'dark') =>
  screen.getByTestId(`digit-sample-${theme}`).querySelectorAll('span')[1] as HTMLElement;
const letter = (theme: 'light' | 'dark') =>
  screen.getByTestId(`digit-sample-${theme}`).querySelectorAll('span')[0] as HTMLElement;

describe('DigitColourField', () => {
  it('shows the default on both themes with no warning', () => {
    render(<Host />);
    expect(digit('light').style.color).toBe('rgb(0, 118, 195)');
    expect(digit('dark').style.color).toBe('rgb(133, 196, 255)');
    expect(screen.getByRole('status').textContent).toBe('');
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

  it('sets a colour by typing and clearing the hex means the default', () => {
    render(<Host />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '#003366' } });
    expect(digit('light').style.color).toBe('rgb(0, 51, 102)');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
    expect(digit('light').style.color).toBe('rgb(0, 118, 195)');
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('keeps the status line mounted as the value changes', () => {
    render(<Host />);
    const status = screen.getByRole('status');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '#ffff00' } });
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toBe('Too low contrast on light; shown in ink.');
  });
});
