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

  it('takes its type from kit tokens, with no fixed sizes', () => {
    const css = readFileSync('src/web/scan/ui/scan-lockup.css', 'utf8');
    expect(css).not.toMatch(/font-size:\s*\d/);
    expect(css).not.toMatch(/font-weight/);
    expect(css).toContain('var(--pk-font-size-sm)');
  });
});
