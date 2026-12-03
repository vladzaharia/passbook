import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../lib/test-utils.tsx';
import { goTo } from './goto.ts';

vi.mock('./goto.ts', () => ({ goTo: vi.fn() }));

beforeEach(() => {
  vi.mocked(goTo).mockClear();
  window.turnstile = { render: vi.fn(() => 'w1'), reset: vi.fn(), remove: vi.fn() };
});
afterEach(() => {
  window.turnstile = undefined;
});

describe('login for Developers and Admin', () => {
  it('is the same card: email, Continue, no Polaris ID button, no holder line', async () => {
    await renderApp('/login?next=%2Fdevelopers', { session: 'anon' });
    const email = await screen.findByLabelText('Email');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeVisible();
    expect(screen.queryByRole('link', { name: /Polaris ID/ })).toBeNull();
    expect(screen.queryByText(/Pass holder\?/)).toBeNull();
    expect(document.activeElement).toBe(email);
  });

  it('keeps an email session here with the reason and one Continue button', async () => {
    await renderApp('/login?next=%2Fdevelopers', { session: 'user', amr: 'magic_link' });
    expect(
      await screen.findByText('Email links open My passes only. Use Polaris ID.'),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Continue with Polaris ID' })).toHaveAttribute(
      'href',
      '/auth/sign-in/continue?next=%2Fdevelopers',
    );
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(goTo).not.toHaveBeenCalled();
  });

  it('still sends a Polaris ID session on', async () => {
    await renderApp('/login?next=%2Fdevelopers', { session: 'developer' });
    await waitFor(() => expect(goTo).toHaveBeenCalledWith('/developers'));
  });

  it.each([
    ['link', 'That pass link does not work. Sign in to see your current passes.'],
    ['pass', 'Use the email this pass was sent to.'],
    ['polaris', 'Email links open My passes only. Use Polaris ID.'],
  ])('says why for ?reason=%s', async (reason, line) => {
    await renderApp(`/login?reason=${reason}`, { session: 'anon' });
    expect(await screen.findByText(line)).toBeVisible();
    expect(await screen.findByLabelText('Email')).toBeVisible();
  });
});
