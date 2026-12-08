import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../../lib/test-utils.tsx';
import { ScanLockup } from './scan-lockup.tsx';

describe('ScanLockup', () => {
  it('is one image named PassBook Scanner', () => {
    render(<ScanLockup />);
    expect(screen.getByRole('img', { name: 'PassBook Scanner' })).toHaveClass('scan-lockup');
  });

  it('is the stack by default and the row on request', () => {
    const { container, rerender } = render(<ScanLockup />);
    expect(container.querySelector('.wl-lk')).toHaveAttribute('data-stack', 'true');
    rerender(<ScanLockup layout="row" />);
    expect(container.querySelector('.wl-lk')).not.toHaveAttribute('data-stack');
  });

  it('auto carries both forms under one image name, the row first', () => {
    const { container } = render(<ScanLockup layout="auto" />);
    expect(screen.getAllByRole('img', { name: 'PassBook Scanner' })).toHaveLength(1);
    const forms = [...container.querySelectorAll('[data-form]')];
    expect(forms.map((form) => form.getAttribute('data-form'))).toEqual(['row', 'stack']);
    expect(forms.every((form) => form.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('takes its type from kit tokens, with no fixed sizes', () => {
    const css = readFileSync('src/web/scan/ui/scan-lockup.css', 'utf8');
    expect(css).not.toMatch(/font-size:\s*\d/);
    expect(css).not.toMatch(/font-weight/);
    expect(css).toContain('var(--pk-font-size-sm)');
  });
});
