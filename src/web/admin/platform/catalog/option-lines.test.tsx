import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, renderApp } from '@/web/lib/test-utils.tsx';
import { BASE_VALUES } from './fixtures.ts';
import { BASE, detail, handlers } from './test-kit.ts';

const values = {
  ...BASE_VALUES,
  trial: { ...BASE_VALUES.trial, nfc: 'off', 'scanning.rules': 'basic', connectors: ['*'] },
  starter: {
    ...BASE_VALUES.starter,
    nfc: 'basic',
    'scanning.rules': 'basic',
    connectors: ['demo', 'shopify/webhook'],
  },
  standard: { ...BASE_VALUES.standard, nfc: 'secure', 'scanning.rules': 'inout' },
};

const cell = (line: string, plan: string) =>
  screen.getByRole('button', { name: new RegExp(`^${line}, ${plan}:`) });

async function open(violations: unknown[] = []) {
  const patches: unknown[] = [];
  await renderApp('/admin/platform/catalog/2', {
    session: 'admin',
    handlers: {
      ...handlers,
      [`${BASE}/2`]: (_u: URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          patches.push(JSON.parse(String(init.body)));
          return json({ ...detail(2, 'draft', 12), planValues: values, etag: '"v3"' });
        }
        return json({ ...detail(2, 'draft', 12), planValues: values, etag: '"v2"' });
      },
      [`${BASE}/2/validate`]: () =>
        json({ version: 2, valid: violations.length === 0, violations }),
      [`${BASE}/1`]: () =>
        json({ ...detail(1, 'published', 10), planValues: values, etag: '"v1"' }),
    },
  });
  await screen.findByRole('grid', { name: 'Features by plan' });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Expand all' }));
  return { user, patches };
}

async function save(user: ReturnType<typeof userEvent.setup>, patches: unknown[]) {
  await user.click(screen.getByRole('button', { name: 'Review and save' }));
  const dialog = await screen.findByRole('dialog', { name: 'Review changes' });
  await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
  await waitFor(() => expect(patches).toHaveLength(1));
}

describe('option lines', () => {
  it('shows one line per option instead of the feature line', async () => {
    await open();
    expect(cell('Basic NFC tags', 'Admit One').getAttribute('aria-label')).toMatch(/: On$/);
    expect(cell('Secure NFC tags', 'Admit One').getAttribute('aria-label')).toMatch(/: Off$/);
    expect(cell('Secure NFC tags', 'Season Pass').getAttribute('aria-label')).toMatch(/: On$/);
    expect(screen.queryByRole('button', { name: /^NFC, / })).toBeNull();
  });

  it('turns Secure NFC tags on and writes the level', async () => {
    const { user, patches } = await open();
    await user.click(cell('Secure NFC tags', 'Admit One'));
    await user.click(await screen.findByRole('radio', { name: 'On' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(cell('Secure NFC tags', 'Admit One').getAttribute('aria-label')).toMatch(
        /On, was Off/,
      ),
    );
    expect(cell('Basic NFC tags', 'Admit One').getAttribute('aria-label')).not.toMatch(/was/);
    expect(screen.getByText('1 change')).toBeInTheDocument();
    await save(user, patches);
    expect(patches).toEqual([{ planValues: { starter: { nfc: 'secure' } } }]);
  });

  it('turns Basic NFC tags off and writes off', async () => {
    const { user, patches } = await open();
    await user.click(cell('Basic NFC tags', 'Admit One'));
    await user.click(await screen.findByRole('radio', { name: 'Off' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(cell('Basic NFC tags', 'Admit One').getAttribute('aria-label')).toMatch(/Off, was On/),
    );
    await save(user, patches);
    expect(patches).toEqual([{ planValues: { starter: { nfc: 'off' } } }]);
  });

  it('turning Basic off on a secure plan turns Secure off too', async () => {
    const { user } = await open();
    await user.click(cell('Basic NFC tags', 'Season Pass'));
    await user.click(await screen.findByRole('radio', { name: 'Off' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(cell('Secure NFC tags', 'Season Pass').getAttribute('aria-label')).toMatch(
        /Off, was On/,
      ),
    );
  });

  it('locks the base level and the types under All connectors', async () => {
    const { user } = await open();
    const checkIn = cell('Check-in', 'Admit One');
    expect(checkIn.getAttribute('aria-label')).toBe('Check-in, Admit One: always on');
    expect(checkIn).toHaveAttribute('aria-disabled', 'true');
    await user.click(checkIn);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cell('Shopify', 'Stub').getAttribute('aria-label')).toBe(
      'Shopify, Stub: included in All connectors',
    );
  });

  it('limits a connector type to recipes', async () => {
    const { user, patches } = await open();
    expect(cell('Shopify', 'Admit One').getAttribute('aria-label')).toMatch(/: Limited: Webhook$/);
    await user.click(cell('Stripe', 'Admit One'));
    await user.click(await screen.findByRole('radio', { name: 'Limited' }));
    await user.type(screen.getByRole('textbox', { name: 'Recipes' }), 'checkout, refund');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await save(user, patches);
    expect(patches).toEqual([
      {
        planValues: {
          starter: { connectors: ['demo', 'shopify/webhook', 'stripe/checkout', 'stripe/refund'] },
        },
      },
    ]);
  });

  it('finds an option by its feature label', async () => {
    const { user } = await open();
    await user.type(screen.getByRole('searchbox', { name: 'Search features' }), 'check-out');
    expect(
      await screen.findByRole('button', { name: /^Check-out, Admit One/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Check-in, / })).toBeNull();
  });

  it('closes Done on an untouched editor without an edit', async () => {
    const { user } = await open();
    await user.click(cell('Secure NFC tags', 'Admit One'));
    await user.click(await screen.findByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(/\d+ changes?$/)).toBeNull();
    expect(cell('Secure NFC tags', 'Admit One').getAttribute('aria-label')).not.toMatch(/was/);
  });

  it('reverts only the line, keeping the key other edits', async () => {
    const { user } = await open();
    await user.click(cell('Stripe', 'Admit One'));
    await user.click(await screen.findByRole('radio', { name: 'On' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(cell('Shopify', 'Admit One'));
    await user.click(await screen.findByRole('radio', { name: 'Off' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(cell('Shopify', 'Admit One').getAttribute('aria-label')).toMatch(/Off, was/),
    );
    await user.click(cell('Shopify', 'Admit One'));
    await user.click(await screen.findByRole('button', { name: 'Revert' }));
    await waitFor(() =>
      expect(cell('Shopify', 'Admit One').getAttribute('aria-label')).toMatch(/Limited: Webhook$/),
    );
    expect(cell('Stripe', 'Admit One').getAttribute('aria-label')).toMatch(/On, was Off/);
    expect(screen.getByText('1 change')).toBeInTheDocument();
  });

  it('reverts a line with Delete', async () => {
    const { user } = await open();
    await user.click(cell('Stripe', 'Admit One'));
    await user.click(await screen.findByRole('radio', { name: 'On' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(cell('Shopify', 'Admit One'));
    await user.click(await screen.findByRole('radio', { name: 'Off' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    cell('Shopify', 'Admit One').focus();
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(cell('Shopify', 'Admit One').getAttribute('aria-label')).toMatch(/Limited: Webhook$/),
    );
    expect(cell('Stripe', 'Admit One').getAttribute('aria-label')).toMatch(/On, was Off/);
  });

  it('shows a plan-order violation on the option cells of that plan', async () => {
    await open([
      {
        rule: 'features-add-up',
        severity: 'error',
        message: 'NFC tags: starter gives less than trial',
      },
    ]);
    await waitFor(() =>
      expect(cell('Basic NFC tags', 'Admit One').getAttribute('aria-label')).toMatch(/error:/),
    );
    expect(cell('Secure NFC tags', 'Admit One').getAttribute('aria-label')).toMatch(/error:/);
    expect(cell('Secure NFC tags', 'Stub').getAttribute('aria-label')).not.toMatch(/error:/);
  });

  it('gives a locked cell a lock and the reason as a tooltip', async () => {
    const { user } = await open();
    const checkIn = cell('Check-in', 'Admit One');
    expect(checkIn.querySelector('svg.lucide-lock')).not.toBeNull();
    await user.hover(checkIn);
    expect((await screen.findAllByText('Always on')).length).toBeGreaterThan(0);
  });
});
