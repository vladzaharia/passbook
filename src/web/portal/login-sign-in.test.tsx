import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { json, problem, renderApp } from '../lib/test-utils.tsx';
import { goTo } from './goto.ts';

vi.mock('./goto.ts', () => ({ goTo: vi.fn() }));

let callbacks: Record<string, (...args: never[]) => void> = {};
beforeEach(() => {
  callbacks = {};
  vi.mocked(goTo).mockClear();
  window.turnstile = {
    render: vi.fn((_el: HTMLElement, o: Record<string, unknown>) => {
      callbacks = o as typeof callbacks;
      return 'w1';
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
});
afterEach(() => {
  window.turnstile = undefined;
  vi.restoreAllMocks();
});

const token = (value: string) => (callbacks.callback as (t: string) => void)(value);

async function setup(answer: () => Response | Promise<Response>, path = '/login?next=%2Fadmin') {
  const user = userEvent.setup();
  const signIn: unknown[] = [];
  const magic: unknown[] = [];
  const view = await renderApp(path, {
    session: 'anon',
    handlers: {
      '/auth/sign-in': async (_u, init) => {
        signIn.push(JSON.parse(String(init?.body)));
        return answer();
      },
      '/auth/magic/request': async (_u, init) => {
        magic.push(JSON.parse(String(init?.body)));
        return json({ ok: true }, 202);
      },
    },
  });
  await user.type(await screen.findByLabelText('Email'), 'sam@example.com');
  await waitFor(() => expect(callbacks.callback).toBeDefined());
  token('tok-1');
  return { user, signIn, magic, ...view };
}
const cont = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Continue' }));

describe('one sign-in card', () => {
  it('sets the sign_in action on the email face and magic_request on the link step', async () => {
    const { user } = await setup(() =>
      json({
        method: 'redirect',
        provider: { id: 'polaris', label: 'Polaris ID' },
        url: '/auth/oidc/start',
      }),
    );
    const actions = () =>
      vi
        .mocked(window.turnstile?.render as NonNullable<typeof window.turnstile>['render'])
        .mock.calls.map(([, o]) => (o as { action: string }).action);
    expect(actions().at(-1)).toBe('sign_in');
    await cont(user);
    await screen.findByRole('button', { name: 'Use email instead' });
    await waitFor(() => expect(actions().at(-1)).toBe('magic_request'));
  });

  it('shows the email face: Email, Continue, passkey autofill, footer', async () => {
    const { container } = await setup(() => json({ method: 'email' }));
    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('autocomplete', 'username webauthn');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeVisible();
    expect(screen.getAllByText('Your passes are tied to your email.')[0]).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
  });

  it('posts the email, the token and next, then shows the code face for method email', async () => {
    const { user, signIn, magic } = await setup(() => json({ method: 'email' }));
    await cont(user);
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(signIn).toEqual([{ email: 'sam@example.com', turnstileToken: 'tok-1', next: '/admin' }]);
    expect(magic).toEqual([]);
    expect(goTo).not.toHaveBeenCalled();
  });

  it('redirect: opens the provider on the same-origin path only, with a way back to email', async () => {
    const { user, magic, container } = await setup(() =>
      json({
        method: 'redirect',
        provider: { id: 'polaris', label: 'Polaris ID' },
        url: '/auth/oidc/start?next=%2Fadmin',
      }),
    );
    await cont(user);
    expect(await screen.findByText('Opening Polaris ID…')).toBeVisible();
    expect(goTo).toHaveBeenCalledWith('/auth/oidc/start?next=%2Fadmin');
    await waitFor(() =>
      expect(document.activeElement).toBe(container.querySelector('[data-side="email"] h1')),
    );
    token('tok-2');
    await user.click(screen.getByRole('button', { name: 'Use email instead' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(magic).toEqual([{ email: 'sam@example.com', turnstileToken: 'tok-2', next: '/admin' }]);
  });

  it.each([
    'https://evil.example/auth/oidc/start',
    '//evil.example/auth/x',
    '/admin',
    '/auth/../x//y',
  ])('refuses to follow %s', async (url) => {
    const { user } = await setup(() =>
      json({ method: 'redirect', provider: { id: 'p', label: 'P' }, url }),
    );
    await cont(user);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(goTo).not.toHaveBeenCalled();
    expect(screen.queryByText(/Opening/)).toBeNull();
  });

  it('choose: one button per provider, the email link, and a way back', async () => {
    const { user, magic } = await setup(() =>
      json({
        method: 'choose',
        providers: [
          { id: 'org', label: 'Acme', url: '/auth/org-sso/acme/start' },
          { id: 'polaris', label: 'Polaris ID', url: '/auth/oidc/start' },
        ],
        email: true,
      }),
    );
    await cont(user);
    expect(await screen.findByRole('heading', { name: 'Choose how to sign in' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Acme' }));
    expect(goTo).toHaveBeenCalledWith('/auth/org-sso/acme/start');
    expect(screen.getByRole('button', { name: 'Polaris ID' })).toBeVisible();
    token('tok-2');
    await user.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(magic).toHaveLength(1);
  });

  it('choose without the email row, and Use another email returns to the field', async () => {
    const { user } = await setup(() =>
      json({
        method: 'choose',
        providers: [{ id: 'org', label: 'Acme', url: '/auth/org-sso/acme/start' }],
        email: false,
      }),
    );
    await cont(user);
    await screen.findByRole('heading', { name: 'Choose how to sign in' });
    expect(screen.queryByRole('button', { name: 'Email me a sign-in link' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Use another email' }));
    expect(screen.getByLabelText('Email')).toHaveValue('sam@example.com');
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  it('a restored page (pageshow persisted) returns to the email face', async () => {
    const { user } = await setup(() =>
      json({
        method: 'redirect',
        provider: { id: 'p', label: 'Polaris ID' },
        url: '/auth/oidc/start',
      }),
    );
    await cont(user);
    await screen.findByText('Opening Polaris ID…');
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeVisible();
    expect(screen.queryByText(/Opening/)).toBeNull();
  });

  it('?use=email skips discovery and posts the magic-link request', async () => {
    const user = userEvent.setup();
    const signIn: unknown[] = [];
    const magic: unknown[] = [];
    await renderApp('/login?use=email', {
      session: 'anon',
      handlers: {
        '/auth/sign-in': async (_u, init) => {
          signIn.push(init?.body);
          return json({ method: 'email' });
        },
        '/auth/magic/request': async (_u, init) => {
          magic.push(JSON.parse(String(init?.body)));
          return json({ ok: true }, 202);
        },
      },
    });
    await user.type(await screen.findByLabelText('Email'), 'sam@example.com');
    await waitFor(() => expect(callbacks.callback).toBeDefined());
    token('tok-1');
    await user.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(signIn).toEqual([]);
    expect(magic).toEqual([{ email: 'sam@example.com', turnstileToken: 'tok-1' }]);
  });

  it('words a failed check and a limit as the other faces do', async () => {
    const { user } = await setup(() => problem(429, 'RATE_LIMITED', 'Too many requests.'));
    await cont(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Try again in a minute/);
    expect(screen.getByRole('button', { name: /Try again in/ })).toBeDisabled();
  });
});
