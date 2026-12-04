import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../lib/test-utils.tsx';

afterEach(() => vi.unstubAllGlobals());

describe('admin layout in the native app', () => {
  it('has no scanner links outside the app', async () => {
    await renderApp('/admin/users', { session: 'admin', memberships: [] });
    await screen.findByRole('heading', { name: 'Users', level: 1 });
    expect(screen.queryByRole('link', { name: 'Scanner' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Back to scanner' })).toBeNull();
  });

  it('has Scanner and Back to scanner in the app', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      userAgent: 'Mozilla/5.0 PassBookStaff/1.0.0 (ios)',
    });
    await renderApp('/admin/users', { session: 'admin', memberships: [] });
    await screen.findByRole('heading', { name: 'Users', level: 1 });
    expect(screen.getByRole('link', { name: 'Scanner' })).toHaveAttribute('href', '/scan');
    expect(screen.getByRole('link', { name: 'Back to scanner' })).toHaveAttribute('href', '/scan');
  });
});
