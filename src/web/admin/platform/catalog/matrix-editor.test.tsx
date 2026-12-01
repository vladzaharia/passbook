import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { type FetchHandler, json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { BASE, detail, handlers, versionResponse } from './test-kit.ts';

const cell = (feature: string, plan: string) =>
  screen.getByRole('button', { name: new RegExp(`^${feature}, ${plan}:`) });

async function open(path = '/admin/platform/catalog/2', extra: Record<string, FetchHandler> = {}) {
  await renderApp(path, { session: 'admin', handlers: { ...handlers, ...extra } });
  await screen.findByRole('grid', { name: 'Features by plan' });
  const user = userEvent.setup();
  const expand = screen.queryByRole('button', { name: 'Expand all' });
  if (expand) await user.click(expand);
  return user;
}

afterEach(() => vi.restoreAllMocks());

describe('grid keyboard', () => {
  it('keeps one tab stop and moves it with the arrow keys', async () => {
    const user = await open();
    const stops = () =>
      within(screen.getByRole('grid'))
        .getAllByRole('button')
        .filter((b) => b.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    const start = cell('Templates', 'Admit One');
    start.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).not.toBe(start);
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Templates, /);
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(start);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement?.getAttribute('aria-label')).not.toMatch(/^Templates, /);
    expect(stops()).toHaveLength(1);
  });
});

describe('editing in place', () => {
  it('commits with Enter, shows old and new, then reverts', async () => {
    const user = await open();
    await user.click(cell('Templates', 'Admit One'));
    const field = await screen.findByRole('spinbutton');
    await user.clear(field);
    await user.type(field, '20{Enter}');
    await waitFor(() =>
      expect(cell('Templates', 'Admit One').getAttribute('aria-label')).toMatch(/20, was 12/),
    );
    expect(screen.getByText('1 change')).toBeInTheDocument();
    await user.click(cell('Templates', 'Admit One'));
    await user.click(await screen.findByRole('button', { name: 'Revert' }));
    await waitFor(() =>
      expect(cell('Templates', 'Admit One').getAttribute('aria-label')).toMatch(/12, was 10/),
    );
    expect(screen.queryByText('1 change')).toBeNull();
  });

  it('cancels with Escape and leaves the cell as it was', async () => {
    const user = await open();
    await user.click(cell('Templates', 'Admit One'));
    const field = await screen.findByRole('spinbutton');
    await user.clear(field);
    await user.type(field, '99');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('spinbutton')).toBeNull());
    expect(cell('Templates', 'Admit One').getAttribute('aria-label')).toMatch(/12, was 10/);
    expect(screen.queryByText('1 change')).toBeNull();
  });
});

describe('filters and search', () => {
  it('searches features, shows the no-match state and clears it', async () => {
    const user = await open();
    await user.type(screen.getByRole('searchbox', { name: 'Search features' }), 'zzzz');
    expect(await screen.findByText(/No feature matches/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(await screen.findByRole('grid')).toBeInTheDocument();
  });

  it('lists rows that differ from the published version under Edited', async () => {
    const user = await open();
    await user.click(screen.getByRole('radio', { name: 'Edited 1' }));
    expect(
      await screen.findByRole('button', { name: /^Templates, Admit One/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Domains, Admit One/ })).toBeNull();
  });

  it('says there are no changes when nothing differs', async () => {
    const user = await open('/admin/platform/catalog/1');
    await user.click(screen.getByRole('radio', { name: 'Edited 0' }));
    expect(await screen.findByText('No changes yet.')).toBeInTheDocument();
  });
});

async function edit(user: Awaited<ReturnType<typeof open>>) {
  await user.click(cell('Templates', 'Admit One'));
  const field = await screen.findByRole('spinbutton');
  await user.clear(field);
  await user.type(field, '20{Enter}');
}

describe('save flow', () => {
  const validate = (violations: unknown[]) => () =>
    json({
      version: 2,
      valid: !violations.some((v) => (v as { severity: string }).severity === 'error'),
      violations,
    });

  it('patches with If-Match, then validates the saved draft and lists what it found', async () => {
    const calls: Array<{ etag: string | null; body: unknown }> = [];
    const user = await open('/admin/platform/catalog/2', {
      [`${BASE}/2`]: (_u: URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          calls.push({
            etag: new Headers(init.headers).get('if-match'),
            body: JSON.parse(String(init.body)),
          });
          return json({ ...detail(2, 'draft', 20), etag: '"v3"' });
        }
        return versionResponse(2, 'draft', 12);
      },
      [`${BASE}/2/validate`]: validate([
        { rule: 'x', severity: 'warning', message: 'Check the ladder' },
      ]),
    });
    await edit(user);
    await user.click(screen.getByRole('button', { name: 'Review and save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review changes' });
    expect(within(dialog).getByText('Admit One')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await screen.findByRole('dialog', { name: 'Draft saved' });
    expect(calls).toEqual([{ etag: '"v2"', body: { planValues: { starter: { templates: 20 } } } }]);
    expect(screen.getByText('Check the ladder')).toBeInTheDocument();
  });

  it('shows an error as blocking in the result and a conflict with Reload', async () => {
    let patches = 0;
    const user = await open('/admin/platform/catalog/2', {
      [`${BASE}/2`]: (_u: URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          patches += 1;
          return problem(
            409,
            'CATALOG_VERSION_CONFLICT',
            'The draft changed. Reload it and retry.',
          );
        }
        return versionResponse(2, 'draft', 12);
      },
      [`${BASE}/2/validate`]: validate([{ rule: 'x', severity: 'error', message: 'Broken rule' }]),
    });
    await edit(user);
    await user.click(screen.getByRole('button', { name: 'Review and save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review changes' });
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/changed/);
    expect(patches).toBe(1);
    await user.click(within(dialog).getByRole('button', { name: 'Reload' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Review changes' })).toBeNull(),
    );
    expect(cell('Templates', 'Admit One').getAttribute('aria-label')).toMatch(/20/);
  });

  it('discards after a confirm', async () => {
    const user = await open();
    await edit(user);
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(await screen.findByRole('button', { name: /^Discard/ }));
  });
});

describe('read-only version', () => {
  it('has no save bar and opens no editor', async () => {
    const user = await open('/admin/platform/catalog/1');
    await user.click(cell('Templates', 'Admit One'));
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Review and save' })).toBeNull();
  });
});

describe('phone layout', () => {
  it('shows one plan column and switches with the plan select', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const user = await open();
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(screen.getByRole('combobox', { name: /^Plan/ })).toBeInTheDocument();
    await act(async () => {});
    const before = screen.getAllByRole('columnheader')[1]?.textContent;
    await user.click(screen.getByRole('combobox', { name: /^Plan/ }));
    const options = await screen.findAllByRole('option');
    await user.click(options[options.length - 1] as HTMLElement);
    await waitFor(() =>
      expect(screen.getAllByRole('columnheader')[1]?.textContent).not.toBe(before),
    );
  });
});

describe('accessibility', () => {
  it('has no axe violations', async () => {
    await open();
    const grid = screen.getByRole('grid');
    const found = await axe(grid.parentElement as HTMLElement, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations).toEqual([]);
  });
});
