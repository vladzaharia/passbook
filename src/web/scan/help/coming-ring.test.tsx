import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { noteServerDate, resetServerClock } from '../api/server-clock.ts';
import { ComingRing } from './coming-ring.tsx';

afterEach(resetServerClock);

describe('ComingRing clock skew', () => {
  it('counts down on the server clock, not the device clock', () => {
    const now = Date.now();
    // The device runs two minutes behind the server.
    noteServerDate({ headers: new Headers({ date: new Date(now + 120_000).toUTCString() }) }, now);
    render(<ComingRing until={now + 120_000 + 5 * 60_000} />);
    expect(screen.getByRole('timer')).toHaveTextContent(/^(5:01|5:00|4:59)$/);
  });

  it('without a server date, uses the device clock', () => {
    const now = Date.now();
    render(<ComingRing until={now + 5 * 60_000} />);
    expect(screen.getByRole('timer')).toHaveTextContent(/^(5:01|5:00|4:59)$/);
  });
});
