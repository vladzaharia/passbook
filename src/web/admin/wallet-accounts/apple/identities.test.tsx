import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { pemBlock } from '../../../../../test/helpers/pem.ts';
import { markCreated } from '../../../ui/created-callout.tsx';
import { remainingDays } from './expiry.tsx';
import { type UploadDraft, validateUpload } from './upload-input.ts';

const DAY = 86_400_000;
const identity = (over: Record<string, unknown> = {}) => ({
  id: 'i1',
  orgId: null,
  label: 'Platform',
  passTypeIdentifier: 'pass.im.plrs.wallet',
  teamIdentifier: 'TEAM123',
  source: 'db',
  certSha256: 'ab12',
  certSubject: 'Pass Type ID: pass.im.plrs.wallet',
  certSerial: '01',
  notBefore: 1_600_000_000_000,
  notAfter: Date.now() + 100.5 * DAY,
  daysRemaining: 100,
  apnsBinding: 'APNS',
  apnsAvailable: true,
  pushMethod: 'certificate',
  pushKey: null,
  apnsHealth: 'healthy',
  nfcEnabled: false,
  isDefault: true,
  createdAt: 1_600_000_000_000,
  ...over,
});

const draft = (over: Partial<UploadDraft> = {}): UploadDraft => ({
  mode: 'pem',
  label: 'Acme',
  certificatePem: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
  privateKeyPem: pemBlock('PRIVATE KEY', 'abc'),
  p12: undefined,
  p12Password: '',
  ...over,
});

describe('validateUpload', () => {
  it('accepts valid PEM input', () => {
    expect(validateUpload(draft())).toEqual({});
  });
  it('explains each PEM problem', () => {
    expect(validateUpload(draft({ label: ' ' })).label).toBe('Required.');
    expect(validateUpload(draft({ certificatePem: 'hello' })).certificatePem).toMatch(
      /BEGIN CERTIFICATE/,
    );
    expect(
      validateUpload(draft({ privateKeyPem: '-----BEGIN ENCRYPTED PRIVATE KEY-----\nx' }))
        .privateKeyPem,
    ).toMatch(/Encrypted/);
    expect(validateUpload(draft({ privateKeyPem: 'nope' })).privateKeyPem).toMatch(
      /BEGIN PRIVATE KEY/,
    );
    expect(validateUpload(draft({ certificatePem: '', privateKeyPem: '' }))).toMatchObject({
      certificatePem: 'Required.',
      privateKeyPem: 'Required.',
    });
  });
  it('checks the .p12 file', () => {
    expect(validateUpload(draft({ mode: 'p12' })).p12).toBe('Choose a .p12 file.');
    const big = new File([new Uint8Array(75_001)], 'a.p12');
    expect(validateUpload(draft({ mode: 'p12', p12: big })).p12).toMatch(/too large/);
    expect(
      validateUpload(draft({ mode: 'p12', p12: new File([new Uint8Array(10)], 'a.p12') })),
    ).toEqual({});
  });
});

describe('remainingDays', () => {
  it('prefers notAfter over the server count', () => {
    expect(remainingDays({ notAfter: 10 * DAY, daysRemaining: 99 }, 0)).toBe(10);
    expect(remainingDays({ notAfter: null, daysRemaining: 7 }, 0)).toBe(7);
    expect(remainingDays({ notAfter: 0, daysRemaining: null }, 2 * DAY)).toBe(-2);
  });
});

const row = (over: Record<string, unknown> = {}) => ({
  id: 'i1',
  provider: 'apple',
  orgId: null,
  label: 'Platform',
  identifier: 'pass.im.plrs.wallet',
  kind: 'platform',
  status: 'active',
  notBefore: 1_600_000_000_000,
  notAfter: Date.now() + 100.5 * DAY,
  rotation: 'manual',
  nextRotationAt: null,
  issuing: true,
  isDefault: true,
  passCount: 12,
  createdAt: 1_600_000_000_000,
  ...over,
});
const page = (items: unknown[]) => () => json({ items, nextCursor: null });

describe('identities list', () => {
  it('shows kind, status, expiry, renewal and pass count, accessible', async () => {
    const { container } = await renderApp('/admin/identities', {
      session: 'admin',
      handlers: {
        '/api/v1/wallet-identities': page([
          row({ passCount: 1204 }),
          row({
            id: 'i2',
            identifier: 'pass.mobile.passbook.acme',
            kind: 'managed',
            status: 'renewing',
            isDefault: false,
            rotation: 'auto',
            nextRotationAt: Date.UTC(2027, 9, 1, 12),
            passCount: 3,
          }),
          row({
            id: 'i3',
            label: 'Old',
            identifier: 'pass.old',
            kind: 'own',
            status: 'expired',
            notAfter: Date.now() - 2.5 * DAY,
            isDefault: false,
          }),
        ]),
      },
    });
    expect(await screen.findByRole('link', { name: 'pass.mobile.passbook.acme' })).toHaveAttribute(
      'href',
      '/admin/platform/wallet-accounts/i2',
    );
    for (const text of ['Managed', 'Renewing', 'Expired', 'Active', 'Oct 1, 2027', 'Manual'])
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getByText('1,204')).toBeInTheDocument();
    expect(screen.getByText(/Old: certificate has expired/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open identity' })).toHaveAttribute(
      'href',
      '/admin/platform/wallet-accounts/i3',
    );
    expect((await axe(container)).violations).toEqual([]);
  });

  it('reads the brand name from the row without a per-org brand lookup', async () => {
    const { fetchMock } = await renderApp('/admin/identities', {
      session: 'admin',
      handlers: {
        '/api/v1/wallet-identities': page([
          row({ id: 'b1', orgId: 'o1', brandId: 'br1', brandName: 'Northside Kids' }),
          row({ id: 'b2', orgId: 'o1', brandId: null, brandName: null, label: 'Own' }),
        ]),
      },
    });
    expect(await screen.findByText('Northside Kids')).toBeInTheDocument();
    expect(screen.getAllByText('Default').length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/brands'))).toBe(false);
  });

  it('sends the filters to the server', async () => {
    const seen: string[] = [];
    await renderApp('/admin/identities', {
      session: 'admin',
      handlers: {
        '/api/v1/wallet-identities': (url) => {
          seen.push(url.search);
          return json({ items: [], nextCursor: null });
        },
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('combobox', { name: /Kind/ }));
    await ui.click(await screen.findByRole('option', { name: 'Managed' }));
    await waitFor(() => expect(seen.some((q) => q.includes('kind=managed'))).toBe(true));
    expect(await screen.findByText('No matches')).toBeInTheDocument();
  });

  it.each([
    [0.5, 'pass.edge: certificate expires today', 'alert'],
    [30.5, 'pass.edge: certificate expires in 30 days', undefined],
  ])('banners a certificate with %s days left', async (days, title, role) => {
    await renderApp('/admin/identities', {
      session: 'admin',
      handlers: {
        '/api/v1/wallet-identities': page([
          row({ id: 'e1', label: 'pass.edge', notAfter: Date.now() + days * DAY }),
        ]),
      },
    });
    const banner = (await screen.findByText(new RegExp(`^${title}, `))).closest(
      'div[class*="rounded-lg"]',
    );
    // Red (role alert) through 7 days; amber (no alert role) from 8 to 30.
    expect(banner?.getAttribute('role') ?? undefined).toBe(role);
  });

  it('does not invent a certificate warning when expiry is unknown', async () => {
    await renderApp('/admin/identities', {
      session: 'admin',
      handlers: { '/api/v1/wallet-identities': page([row({ notAfter: null })]) },
    });
    expect(await screen.findByRole('link', { name: 'pass.im.plrs.wallet' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open identity' })).toBeNull();
  });

  it('flags a certificate whose validity period has not begun', async () => {
    await renderApp('/admin/identities', {
      session: 'admin',
      handlers: { '/api/v1/wallet-identities': page([row({ notBefore: Date.now() + DAY })]) },
    });
    expect(await screen.findByRole('link', { name: 'Open identity' })).toHaveAttribute(
      'href',
      '/admin/platform/wallet-accounts/i1',
    );
    expect(screen.getByText(/certificate is not yet valid/)).toBeInTheDocument();
  });

  it('updates the certificate review from later loaded pages', async () => {
    await renderApp('/admin/identities', {
      session: 'admin',
      handlers: {
        '/api/v1/wallet-identities': (url) =>
          url.searchParams.get('cursor')
            ? json({
                items: [row({ id: 'i2', label: 'Due', notAfter: Date.now() + DAY })],
                nextCursor: null,
              })
            : json({ items: [row()], nextCursor: 'next' }),
      },
    });
    const ui = userEvent.setup();
    expect(await screen.findByRole('link', { name: 'pass.im.plrs.wallet' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open identity' })).toBeNull();
    await ui.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('link', { name: 'Open identity' })).toHaveAttribute(
      'href',
      '/admin/platform/wallet-accounts/i2',
    );
  });

  it('shows the empty state with both actions', async () => {
    const { container } = await renderApp('/admin/identities', {
      session: 'admin',
      handlers: { '/api/v1/wallet-identities': page([]) },
    });
    expect(await screen.findByText('No identities')).toBeInTheDocument();
    expect(container.querySelector('[data-art="certificate"]')).not.toBeNull();
    expect(screen.getAllByRole('button', { name: 'New managed ID' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument();
  });

  it('shows an error', async () => {
    await renderApp('/admin/identities', {
      session: 'admin',
      handlers: { '/api/v1/wallet-identities': () => problem(500, 'x', 'x') },
    });
    const line = await screen.findByText('Identities did not load.');
    expect(line.closest('[role="alert"]')).toHaveTextContent('Something went wrong');
  });

  it('validates before upload and shows the server error', async () => {
    let posted = 0;
    await renderApp('/admin/identities', {
      session: 'admin',
      handlers: {
        '/api/v1/wallet-identities': page([]),
        '/api/v1/identities': (_u, init) => {
          if (init?.method === 'POST') {
            posted++;
            return problem(422, 'invalid_certificate', 'Certificate and key do not match.', [
              { path: 'privateKeyPem', message: 'Key does not match the certificate.' },
            ]);
          }
          return json({ items: [], nextCursor: null });
        },
      },
    });
    const ui = userEvent.setup();
    await screen.findByText('No identities');
    await ui.click(screen.getByRole('button', { name: 'Upload' }));
    const dialog = await screen.findByRole('dialog');
    const next = () => ui.click(within(dialog).getByRole('button', { name: 'Next' }));
    await next();
    expect(await within(dialog).findByText('Required.')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByLabelText(/Label/)).toHaveFocus());
    await ui.type(within(dialog).getByLabelText(/Label/), 'Acme');
    await next();
    await next();
    expect(await within(dialog).findByText('Choose a .p12 file.')).toBeInTheDocument();
    expect(dialog.querySelector('input[type="file"]')).toHaveAttribute('aria-invalid', 'true');
    expect(posted).toBe(0);

    await ui.click(within(dialog).getByRole('radio', { name: 'PEM certificate and key' }));
    await ui.click(within(dialog).getByLabelText('Certificate (PEM)'));
    await ui.paste('-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----');
    await ui.click(within(dialog).getByLabelText('Private key (PEM)'));
    await ui.paste(pemBlock('PRIVATE KEY', 'abc'));
    await next();
    await ui.click(within(dialog).getByRole('button', { name: 'Upload identity' }));
    expect(
      await within(dialog).findByText('Key does not match the certificate.'),
    ).toBeInTheDocument();
    expect(posted).toBe(1);
  });
});

describe('identity detail', () => {
  it('shows APNs instructions when the binding is missing', async () => {
    const { container } = await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1': () =>
          json(
            identity({
              apnsAvailable: false,
              pushMethod: 'none',
              apnsBinding: null,
              apnsHealth: 'unknown',
              source: 'env',
            }),
          ),
      },
    });
    expect(await screen.findByText('Push')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add push key' })).toBeInTheDocument();
    expect(screen.getByText(/mtls-certificate upload/)).toBeInTheDocument();
    expect(screen.getAllByText('Not set up').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Check' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Readiness checks' })).toBeNull();
    expect(screen.queryByText('Not assessed here')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Replace certificate' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'More' }));
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
    await userEvent.setup().keyboard('{Escape}');
    expect((await axe(container)).violations).toEqual([]);
  });

  it('adds a push key from a .p8 file and fills the key ID from its name', async () => {
    let body: Record<string, unknown> | undefined;
    const none = identity({ apnsAvailable: false, apnsBinding: null, pushMethod: 'none' });
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1/push-key': (_u, init) => {
          body = JSON.parse(String(init?.body));
          return json(none);
        },
        '/api/v1/identities/i1': () => json(none),
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Add push key' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.querySelector('input[type=file]')).toHaveFocus());
    await ui.click(within(dialog).getByRole('button', { name: 'Add key' }));
    expect(await within(dialog).findByText('Choose a .p8 file.')).toBeInTheDocument();
    const file = new File([pemBlock('PRIVATE KEY', 'AAAA')], 'AuthKey_AB12CD34EF.p8');
    await ui.upload(dialog.querySelector('input[type=file]') as HTMLInputElement, file);
    expect(within(dialog).getByLabelText(/Key ID/)).toHaveValue('AB12CD34EF');
    await ui.click(within(dialog).getByRole('button', { name: 'Add key' }));
    await waitFor(() => expect(body).toMatchObject({ keyId: 'AB12CD34EF' }));
    expect(String(body?.p8)).toContain('BEGIN PRIVATE KEY');
  });

  it('shows the push key and removes it after confirming', async () => {
    let removed = 0;
    const keyed = identity({
      apnsBinding: null,
      pushMethod: 'key',
      pushKey: {
        keyId: 'AB12CD34EF',
        createdAt: 1_600_000_000_000,
        rotatedAt: null,
        identityCount: 2,
        dependentCount: 2,
      },
    });
    const { container } = await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1/push-key': (_u, init) => {
          if (init?.method === 'DELETE') removed++;
          return json(identity({ apnsAvailable: false, apnsBinding: null, pushMethod: 'none' }));
        },
        '/api/v1/identities/i1': () => json(keyed),
      },
    });
    const ui = userEvent.setup();
    expect(await screen.findByText('AB12CD34EF')).toBeInTheDocument();
    expect(screen.getAllByText('Push key').length).toBeGreaterThan(0);
    expect(screen.getByText('TEAM123, 2 identities')).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
    await ui.click(screen.getByRole('button', { name: 'Remove key' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/2 identities of team TEAM123 lose push/)).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('button', { name: 'Remove key' }));
    await waitFor(() => expect(removed).toBe(1));
  });

  it('warns about dependents when removing a key on a bound identity', async () => {
    const bound = identity({
      pushKey: {
        keyId: 'AB12CD34EF',
        createdAt: 1_600_000_000_000,
        rotatedAt: null,
        identityCount: 2,
        dependentCount: 1,
      },
    });
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: { '/api/v1/identities/i1': () => json(bound) },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Remove key' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/1 identity of team TEAM123 lose push/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/keep using the certificate binding/)).toBeNull();
  });

  it('saves edits with a null binding when cleared', async () => {
    let body: unknown;
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1': (_u, init) => {
          if (init?.method === 'PATCH') {
            body = JSON.parse(String(init.body));
            return json(identity({ label: 'Renamed', apnsBinding: null }));
          }
          return json(identity());
        },
      },
    });
    const ui = userEvent.setup();
    const label = await screen.findByLabelText(/Label/);
    expect(screen.getByText(/Existing passes keep their identity/)).toBeInTheDocument();
    await ui.clear(label);
    await ui.type(label, 'Renamed');
    await ui.clear(screen.getByLabelText('APNs binding'));
    await ui.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(body).toEqual({
        label: 'Renamed',
        nfcEnabled: false,
        isDefault: true,
        apnsBinding: null,
      }),
    );
  });

  it('omits the binding when saving an env identity', async () => {
    let body: Record<string, unknown> | undefined;
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1': (_u, init) => {
          if (init?.method === 'PATCH') {
            body = JSON.parse(String(init.body));
            return json(identity({ source: 'env', nfcEnabled: true }));
          }
          return json(identity({ source: 'env' }));
        },
      },
    });
    const ui = userEvent.setup();
    expect(screen.queryByLabelText('APNs binding')).not.toBeInTheDocument();
    expect(await screen.findByText('Set in the environment')).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Default identity' })).toBeNull();
    expect(screen.getByText('Default identity')).toBeInTheDocument();
    await ui.click(screen.getByRole('switch', { name: 'NFC' }));
    await ui.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toEqual({ label: 'Platform', nfcEnabled: true, isDefault: true });
  });

  it('deletes after confirmation and replaces the page in history', async () => {
    let deleted = false;
    const { router } = await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/wallet-identities': page([]),
        '/api/v1/identities/i1': (_u, init) => {
          if (init?.method === 'DELETE') {
            deleted = true;
            return json({ ok: true });
          }
          return json(identity());
        },
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'More' }));
    await ui.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(deleted).toBe(false);
    await ui.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }),
    );
    await waitFor(() => expect(deleted).toBe(true));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/platform/wallet-accounts'),
    );
    expect(router.history.length).toBe(1);
  });

  it('opens a new upload on its page with the next steps', async () => {
    const { router } = await renderApp('/admin/identities', {
      session: 'admin',
      handlers: {
        '/api/v1/wallet-identities': page([]),
        '/api/v1/identities': () =>
          json(identity({ id: 'i9', label: 'Acme', isDefault: false }), 201),
        '/api/v1/identities/i9': () =>
          json(identity({ id: 'i9', label: 'Acme', isDefault: false })),
      },
    });
    const ui = userEvent.setup();
    await screen.findByText('No identities');
    await ui.click(screen.getByRole('button', { name: 'Upload' }));
    const dialog = await screen.findByRole('dialog');
    await ui.type(within(dialog).getByLabelText(/Label/), 'Acme');
    await ui.click(within(dialog).getByRole('button', { name: 'Next' }));
    await ui.click(await within(dialog).findByRole('radio', { name: 'PEM certificate and key' }));
    await ui.click(within(dialog).getByLabelText('Certificate (PEM)'));
    await ui.paste('-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----');
    await ui.click(within(dialog).getByLabelText('Private key (PEM)'));
    await ui.paste(pemBlock('PRIVATE KEY', 'abc'));
    await ui.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('region', { name: 'Identity' })).toHaveTextContent('Acme');
    await ui.click(within(dialog).getByRole('button', { name: 'Upload identity' }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/platform/wallet-accounts/i9'),
    );
    expect(await screen.findByText('Identity uploaded')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Use in an organization' })).toHaveAttribute(
      'href',
      '/admin/orgs',
    );
    await ui.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Identity uploaded')).toBeNull();
  });

  it('links a newly uploaded organization identity to the authorized workspace', async () => {
    markCreated('identity:i1');
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      memberships: [membershipFixture('o1')],
      handlers: {
        '/api/v1/identities/i1': () => json(identity({ orgId: 'o1' })),
      },
    });
    const link = await screen.findByRole('link', { name: 'Use in o1' });
    const url = new URL(link.getAttribute('href') ?? '', 'https://wallet.test');
    expect(url.pathname).toBe('/admin/orgs/o1');
    expect(url.searchParams.get('view')).toBe('workspace');
    expect(url.searchParams.get('orgId')).toBe('o1');
  });

  it('does not offer tenant identity configuration without organization management', async () => {
    markCreated('identity:i1');
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      memberships: [membershipFixture('o1', { roles: ['read_only'], capabilities: ['org:read'] })],
      handlers: {
        '/api/v1/identities/i1': () => json(identity({ orgId: 'o1' })),
      },
    });
    expect(await screen.findByRole('link', { name: 'View o1' })).toHaveAttribute(
      'href',
      '/admin/orgs/o1',
    );
    expect(screen.queryByRole('link', { name: 'Use in o1' })).toBeNull();
  });

  it('re-signs all passes of the identity after confirmation', async () => {
    let body: unknown;
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1': () => json(identity({ passCount: 45 })),
        '/api/v1/passes/bulk-reissue': (_u, init) => {
          body = JSON.parse(String(init?.body));
          return json({ workflowInstanceId: 'bulk-1' });
        },
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'More' }));
    await ui.click(await screen.findByRole('menuitem', { name: 'Re-sign 45 passes' }));
    expect(body).toBeUndefined();
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Re-sign 45 passes?')).toBeVisible();
    await ui.click(within(dialog).getByRole('button', { name: 'Re-sign' }));
    await waitFor(() => expect(body).toEqual({ cause: 'resign', identityId: 'i1' }));
  });

  it.each([
    [{ health: 'healthy', status: 400, reason: 'BadDeviceToken' }, 'Healthy'],
    [
      { health: 'failing', status: 403, reason: 'BadCertificate' },
      'Apple rejected the push certificate. Upload a new one.',
    ],
  ])('checks APNs and shows the result inline', async (reply, line) => {
    let calls = 0;
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1/apns-check': () => {
          calls += 1;
          return json({ ...reply, checkedAt: 1_700_000_000_000 });
        },
        '/api/v1/identities/i1': () => json(identity({ apnsHealth: 'unknown' })),
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Check' }));
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(calls).toBe(1);
    if (reply.health === 'failing')
      expect(screen.getByText('BadCertificate')).toHaveClass('font-mono');
  });

  it('shows the error when the check fails', async () => {
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1/apns-check': () =>
          problem(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.'),
        '/api/v1/identities/i1': () => json(identity()),
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Check' }));
    expect(await screen.findByText(/Too many requests/)).toBeInTheDocument();
  });

  it('shows when the recorded certificate is not yet valid', async () => {
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1': () => json(identity({ notBefore: Date.now() + DAY })),
      },
    });
    expect(await screen.findByText('Certificate is not yet valid')).toBeInTheDocument();
    expect(screen.getByText('Valid from')).toBeInTheDocument();
  });

  it('shows unknown expiry without offering replacement for an environment identity', async () => {
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1': () =>
          json(identity({ source: 'env', notAfter: null, daysRemaining: null })),
      },
    });
    expect(await screen.findByText('Certificate expiry is unknown')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Replace certificate' })).toBeNull();
  });

  it('opens renewal from the lifecycle panel and keeps the draft when replacement fails', async () => {
    const certificate = '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----';
    const privateKey = pemBlock('PRIVATE KEY', 'abc');
    let attempts = 0;
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1': () => json(identity({ notAfter: Date.now() - DAY })),
        '/api/v1/identities/i1/rotate': () => {
          attempts++;
          return problem(422, 'invalid_certificate', 'Certificate not accepted.');
        },
      },
    });
    const ui = userEvent.setup();
    expect(await screen.findByText('Certificate has expired')).toBeInTheDocument();
    const opener = screen.getByRole('button', { name: 'Replace certificate' });
    await ui.click(opener);
    const firstDialog = await screen.findByRole('dialog', { name: 'Replace certificate' });
    await ui.click(within(firstDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(opener).toHaveFocus());
    await ui.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Replace certificate' });
    await ui.click(within(dialog).getByRole('radio', { name: 'PEM certificate and key' }));
    await ui.type(within(dialog).getByLabelText('Certificate (PEM)'), certificate);
    await ui.type(within(dialog).getByLabelText('Private key (PEM)'), privateKey);
    await ui.click(within(dialog).getByRole('button', { name: 'Replace certificate' }));
    expect(await within(dialog).findByText('Certificate not accepted.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Certificate (PEM)')).toHaveValue(certificate);
    expect(within(dialog).getByLabelText('Private key (PEM)')).toHaveValue(privateKey);
    expect(attempts).toBe(1);
  });

  it('rotates the certificate from PEM input', async () => {
    let body: unknown;
    await renderApp('/admin/platform/wallet-accounts/i1', {
      session: 'admin',
      handlers: {
        '/api/v1/identities/i1': () => json(identity()),
        '/api/v1/identities/i1/rotate': (_u, init) => {
          body = JSON.parse(String(init?.body));
          return json(identity());
        },
      },
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'More' }));
    await ui.click(await screen.findByRole('menuitem', { name: 'Replace certificate' }));
    const dialog = await screen.findByRole('dialog');
    await ui.click(within(dialog).getByRole('button', { name: 'Replace certificate' }));
    expect(await within(dialog).findByText('Choose a .p12 file.')).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('radio', { name: 'PEM certificate and key' }));
    await ui.type(
      within(dialog).getByLabelText('Certificate (PEM)'),
      '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
    );
    await ui.type(
      within(dialog).getByLabelText('Private key (PEM)'),
      pemBlock('PRIVATE KEY', 'abc'),
    );
    await ui.click(within(dialog).getByRole('button', { name: 'Replace certificate' }));
    await waitFor(() =>
      expect(body).toEqual({
        certificatePem: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
        privateKeyPem: pemBlock('PRIVATE KEY', 'abc'),
      }),
    );
  });

  it('shows not found with the way back to the list', async () => {
    await renderApp('/admin/identities/zzz', { session: 'admin' });
    expect(await screen.findByText('Apple identity not found')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Identity' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Apple identities' })).toHaveAttribute(
      'href',
      '/admin/platform/wallet-accounts',
    );
  });
});
