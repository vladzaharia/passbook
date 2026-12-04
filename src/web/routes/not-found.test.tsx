import { isRedirect, redirect } from '@tanstack/react-router';
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { renderApp } from '../lib/test-utils.tsx';

afterEach(() => vi.unstubAllGlobals());

// The real guard asks for a full document load (guards.test.ts pins that); jsdom cannot navigate, so here the
// same redirect is followed in the router and these tests read where it leads.
vi.mock('../lib/guards.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.ts')>();
  return {
    ...actual,
    requireSession: async (...args: Parameters<typeof actual.requireSession>) => {
      try {
        return await actual.requireSession(...args);
      } catch (error) {
        if (isRedirect(error)) throw redirect({ ...error.options, reloadDocument: false });
        throw error;
      }
    },
  };
});

describe('unknown URLs', () => {
  it('show the not-found page with Sign in to a signed-out visitor', async () => {
    await renderApp('/no-such-page', { session: 'anon' });
    expect(await screen.findByRole('heading', { name: STATE_COPY.pageNotFound })).toBeVisible();
    // The menubar's Sign in and the page's way out both lead to /login.
    const links = await screen.findAllByRole('link', { name: 'Sign in' });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link).toHaveAttribute('href', '/login');
  });

  it('send a signed-out visitor from a real holder page to Sign in', async () => {
    await renderApp('/account', { session: 'anon' });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  it('offer My passes to a signed-in visitor', async () => {
    await renderApp('/no-such-page', { session: 'user' });
    expect(await screen.findByRole('link', { name: STATE_COPY.goToMyPasses })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
  });

  it('send a signed-out visitor from a pass link to Sign in, keeping the way back', async () => {
    const { router } = await renderApp('/passes/p1', { session: 'anon' });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toMatchObject({ next: '/passes/p1' });
  });

  it('send a signed-out visitor from the approval mail link to Sign in, keeping the way back', async () => {
    const { router } = await renderApp('/account/approvals/ov1', { session: 'anon' });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toMatchObject({ next: '/account/approvals/ov1' });
    expect(router.state.location.hash).toBe('');
  });

  it('offer no way out until the session is known', async () => {
    await renderApp('/no-such-page', {
      session: 'user',
      handlers: { '/api/v1/session': () => new Promise<Response>(() => {}) },
    });
    expect(await screen.findByRole('heading', { name: STATE_COPY.pageNotFound })).toBeVisible();
    expect(screen.queryByRole('link', { name: STATE_COPY.goToMyPasses })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
  });
});
