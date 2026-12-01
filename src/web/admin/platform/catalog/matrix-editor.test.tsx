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
    await user.click(screen.getByRole('radio', { name: 'Edited' }));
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

  const patching = (onPatch: (init: RequestInit) => Response, tpl = 12) => ({
    [`${BASE}/2`]: (_u: URL, init?: RequestInit) =>
      init?.method === 'PATCH' ? onPatch(init) : versionResponse(2, 'draft', tpl),
  });

  async function reviewAndSave(user: Awaited<ReturnType<typeof open>>) {
    await user.click(screen.getByRole('button', { name: 'Review and save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review changes' });
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    return dialog;
  }

  it('shows an error as blocking in the result', async () => {
    const user = await open('/admin/platform/catalog/2', {
      ...patching(() => json({ ...detail(2, 'draft', 20), etag: '"v3"' })),
      [`${BASE}/2/validate`]: validate([{ rule: 'x', severity: 'error', message: 'Broken rule' }]),
    });
    await edit(user);
    await reviewAndSave(user);
    const dialog = await screen.findByRole('dialog', { name: 'Draft saved' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 error to fix');
  });

  it('keeps a conflict until Reload, flags a cell changed by someone else and uses the new etag', async () => {
    const etags: Array<string | null> = [];
    let patches = 0;
    let templates = 12;
    let etag = '"v2"';
    const user = await open('/admin/platform/catalog/2', {
      [`${BASE}/2`]: (_u: URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          etags.push(new Headers(init.headers).get('if-match'));
          patches += 1;
          if (patches === 1)
            return problem(409, 'CATALOG_VERSION_CONFLICT', 'The draft changed. Reload it.');
          return json({ ...detail(2, 'draft', 20), etag: '"v4"' });
        }
        return json({ ...detail(2, 'draft', templates), etag });
      },
      [`${BASE}/2/validate`]: validate([]),
    });
    await edit(user);
    const dialog = await reviewAndSave(user);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/changed/);
    templates = 15;
    etag = '"v3"';
    await user.click(within(dialog).getByRole('button', { name: 'Reload' }));
    expect(
      await within(dialog).findByText(/Changed by someone else: was 12, now 15, yours 20/),
    ).toBeInTheDocument();
    const save = within(dialog).getByRole('button', { name: 'Save draft' });
    expect(save).toBeDisabled();
    expect(
      screen
        .getByRole('button', { name: /^Templates, Admit One:/, hidden: true })
        .getAttribute('aria-label'),
    ).toMatch(/Changed by someone else/);
    await user.click(within(dialog).getByRole('checkbox', { name: /^Keep mine/ }));
    await user.click(save);
    await waitFor(() => expect(patches).toBe(2));
    expect(etags).toEqual(['"v2"', '"v3"']);
  });

  it('says the version was published, keeps the edits visible, then goes read-only', async () => {
    const user = await open('/admin/platform/catalog/2', {
      ...patching(() => problem(409, 'CATALOG_NOT_DRAFT', 'Version 2 is published.')),
    });
    await edit(user);
    const dialog = await reviewAndSave(user);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Version 2 was published. 1 change was not saved.',
    );
    expect(within(dialog).getByText('20')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Reload' })).toBeNull();
    await user.click(
      within(dialog).getAllByRole('button', { name: 'Close' }).at(-1) as HTMLElement,
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Review and save' })).toBeNull();
    await user.click(cell('Templates', 'Admit One'));
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('discards after a confirm', async () => {
    const user = await open();
    await edit(user);
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(await screen.findByRole('button', { name: /^Discard/ }));
    await waitFor(() =>
      expect(cell('Templates', 'Admit One').getAttribute('aria-label')).toMatch(/12, was 10/),
    );
    expect(screen.queryByRole('button', { name: 'Review and save' })).toBeNull();
    expect(screen.queryByText('1 change')).toBeNull();
  });
});

describe('limit editor', () => {
  it('commits a typed value on an outside click', async () => {
    const user = await open();
    await user.click(cell('Templates', 'Admit One'));
    const field = await screen.findByRole('spinbutton');
    await user.clear(field);
    await user.type(field, '31');
    await user.click(document.body);
    await waitFor(() =>
      expect(cell('Templates', 'Admit One').getAttribute('aria-label')).toMatch(/31, was 12/),
    );
  });

  it('keeps the editor open with an error when the typed value is not valid', async () => {
    const user = await open();
    await user.click(cell('Templates', 'Admit One'));
    const field = await screen.findByRole('spinbutton');
    await user.clear(field);
    await user.click(document.body);
    expect(await screen.findByText('Enter a whole number, 0 or more.')).toBeInTheDocument();
    expect(screen.getByRole('spinbutton')).toBeInTheDocument();
  });
});

describe('No limit', () => {
  const patches: Array<{ etag: string | null; body: unknown }> = [];
  const saving = (reply: (n: number) => Response) => ({
    [`${BASE}/2`]: (_u: URL, init?: RequestInit) => {
      if (init?.method !== 'PATCH') return versionResponse(2, 'draft', 12);
      patches.push({
        etag: new Headers(init.headers).get('if-match'),
        body: JSON.parse(String(init.body)),
      });
      return reply(patches.length);
    },
    [`${BASE}/2/validate`]: () => json({ version: 2, valid: true, violations: [] }),
  });
  const noLimit = async (user: Awaited<ReturnType<typeof open>>) => {
    await user.click(cell('Templates', 'Admit One'));
    await user.click(await screen.findByRole('checkbox', { name: 'No limit' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
  };
  const saveDraft = async (user: Awaited<ReturnType<typeof open>>) => {
    await user.click(screen.getByRole('button', { name: 'Review and save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Review changes' });
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    return dialog;
  };

  it('sets a limit to No limit, reviews it as 12 to No limit and patches null with If-Match', async () => {
    patches.length = 0;
    const user = await open(
      '/admin/platform/catalog/2',
      saving(() => json({ ...detail(2, 'draft', 12), etag: '"v3"' })),
    );
    await noLimit(user);
    expect(cell('Templates', 'Admit One').getAttribute('aria-label')).toMatch(/No limit, was 12/);
    await user.click(screen.getByRole('button', { name: 'Review and save' }));
    const review = await screen.findByRole('dialog', { name: 'Review changes' });
    expect(within(review).getByText('12')).toBeInTheDocument();
    expect(within(review).getByText('No limit')).toBeInTheDocument();
    await user.click(within(review).getByRole('button', { name: 'Save draft' }));
    await screen.findByRole('dialog', { name: 'Draft saved' }).catch(() => undefined);
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({
      etag: '"v2"',
      body: { planValues: { starter: { templates: null } } },
    });
  });

  it('edits an unlimited cell to a number and back to No limit', async () => {
    const user = await open();
    const standard = () => cell('Templates', 'Season Pass');
    expect(standard().getAttribute('aria-label')).toMatch(/No limit/);
    await user.click(standard());
    expect(await screen.findByRole('checkbox', { name: 'No limit' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'No limit' }));
    const field = await screen.findByRole('spinbutton');
    await user.type(field, '40');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(standard().getAttribute('aria-label')).toMatch(/40, was No limit/));
    await user.click(standard());
    await user.click(await screen.findByRole('checkbox', { name: 'No limit' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText('1 change')).toBeNull());
  });

  it('uses the etag from the saved draft body on the next save', async () => {
    patches.length = 0;
    const user = await open(
      '/admin/platform/catalog/2',
      saving(() => json({ ...detail(2, 'draft', 12), etag: '"v7"' })),
    );
    await noLimit(user);
    await saveDraft(user);
    await waitFor(() => expect(patches).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(cell('Templates', 'Admit One'));
    await user.click(await screen.findByRole('checkbox', { name: 'No limit' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await saveDraft(user);
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]?.etag).toBe('"v7"');
  });

  it('lists what a 422 names, marks the cell and keeps the edit', async () => {
    patches.length = 0;
    const user = await open(
      '/admin/platform/catalog/2',
      saving(() =>
        problem(422, 'CATALOG_PATCH_INVALID', 'Invalid: value for starter.templates.', [
          { path: '/planValues/starter/templates', message: 'Bad.', code: 'invalid_value' },
          { path: '/rows/9', message: 'Unknown row.', code: 'unknown' },
        ]),
      ),
    );
    await noLimit(user);
    const dialog = await saveDraft(user);
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Templates, Admit One: Not a valid value.');
    expect(alert).toHaveTextContent('Unknown row.');
    expect(within(dialog).getByRole('button', { name: 'Save draft' })).toBeEnabled();
    expect(
      screen
        .getByRole('button', { name: /^Templates, Admit One:/, hidden: true })
        .getAttribute('aria-label'),
    ).toMatch(/Not a valid value/);
    expect(within(dialog).getByText('No limit')).toBeInTheDocument();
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
