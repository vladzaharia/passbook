import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MenubarSearch } from './menubar.tsx';

describe('MenubarSearch', () => {
  it('renders the labelled field from lg and an icon button below', () => {
    render(<MenubarSearch label="Search" hint="Ctrl K" />);
    const buttons = screen.getAllByRole('button', { hidden: true });
    expect(buttons).toHaveLength(2);
    const [icon, field] = buttons;
    expect(icon?.className).toContain('lg:hidden');
    expect(icon?.className).not.toContain('max-lg:hidden');
    expect(field?.className).toContain('max-lg:hidden');
    expect(field?.textContent).toContain('Search');
    expect(field?.textContent).toContain('Ctrl K');
  });

  it('names the icon button', () => {
    render(<MenubarSearch label="Search" />);
    const icon = screen.getAllByRole('button', { hidden: true })[0];
    expect(icon?.getAttribute('aria-label')).toBe('Search');
    expect(icon?.textContent).toBe('');
  });
});
