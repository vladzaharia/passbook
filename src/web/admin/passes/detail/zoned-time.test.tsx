import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { At } from './zoned-time.tsx';

describe('At', () => {
  it('reads the exact time in the org zone', () => {
    const at = Date.UTC(2026, 11, 4, 3, 42);
    render(<At at={at} now={at + 120_000} zone="America/Los_Angeles" />);
    const time = screen.getByText('2 minutes ago');
    expect(time).toHaveAttribute('title', 'Dec 3, 2026, 7:42 PM');
  });
});
