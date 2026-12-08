import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json, renderApp } from '@/web/lib/test-utils.tsx';
import { setDock } from '@/web/ui/lesson/dock-store.ts';
import {
  memoryStorage,
  northwind,
  openAction,
  otherHandlers,
  person,
} from './staff-test-fixtures.ts';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  setDock({ active: null, step: null });
  resetModeForTests();
  vi.unstubAllGlobals();
});

const anchors = (root: ParentNode) =>
  new Set([...root.querySelectorAll('[data-tour]')].map((e) => e.getAttribute('data-tour')));

async function open(handlers: Record<string, never> | object = {}) {
  return renderApp('/admin/scanning?tab=staff&orgId=o1', {
    session: 'admin',
    memberships: [northwind],
    selectedOrg: 'o1',
    handlers: { ...otherHandlers, ...handlers },
  });
}

describe('Staff and PINs lesson anchors', () => {
  it('renders the page anchors and the add dialog anchors', async () => {
    const { container } = await open({
      '/api/v1/scan-staff': () => json({ items: [person({ name: 'Avery' })] }),
    });
    await screen.findByText('Avery');
    for (const a of ['st-tab', 'st-banner', 'st-add', 'st-list'])
      expect(anchors(container)).toContain(a);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add staff' }));
    const form = screen.getByRole('dialog', { name: 'Add staff' });
    expect(anchors(form)).toEqual(new Set(['st-name', 'st-role-desk', 'st-role-manager']));
  });

  it('shows the PIN panel anchor after an add, and the reset confirm anchor', async () => {
    const created = person({ name: 'Riley Practice', role: 'desk' });
    await open({
      '/api/v1/scan-staff': (_url: string, init?: RequestInit) =>
        init?.method === 'POST'
          ? json({ staff: created, pin: '048219' }, 201)
          : json({ items: [created] }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add staff' }));
    const form = screen.getByRole('dialog', { name: 'Add staff' });
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Riley Practice');
    await user.click(within(form).getByRole('button', { name: 'Add staff' }));
    const reveal = await screen.findByRole('dialog', { name: "Riley Practice's PIN" });
    expect(anchors(reveal)).toContain('st-pin');
    await user.click(within(reveal).getByRole('checkbox', { name: 'I saved the PIN' }));
    await user.click(within(reveal).getByRole('button', { name: 'Done' }));
    await openAction('Riley Practice', 'Reset PIN');
    await screen.findByRole('alertdialog');
    expect(anchors(document.body)).toContain('st-confirm-reset');
  });
});

describe('Add staff while the lesson runs', () => {
  const create = async (mode: 'test' | 'live') => {
    setMode(mode);
    setDock({ active: 'staff-and-pins', step: null });
    let body: unknown;
    await open({
      '/api/v1/scan-staff': (_url: string, init?: RequestInit) => {
        if (init?.method !== 'POST') return json({ items: [] });
        body = JSON.parse(String(init.body));
        return json({ staff: person({ name: 'Riley Practice' }), pin: '048219' }, 201);
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add staff' }));
    const form = screen.getByRole('dialog', { name: 'Add staff' });
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Riley Practice');
    await user.click(within(form).getByRole('button', { name: 'Add staff' }));
    return {
      form,
      get body() {
        return body;
      },
    };
  };

  it('makes a practice row in Test', async () => {
    const run = await create('test');
    await screen.findByRole('dialog', { name: "Riley Practice's PIN" });
    expect(run.body).toMatchObject({ orgId: 'o1', name: 'Riley Practice', practice: true });
  });

  it('adds an ordinary row in Live, with no practice note', async () => {
    const run = await create('live');
    await screen.findByRole('dialog', { name: "Riley Practice's PIN" });
    expect(run.body).toMatchObject({ orgId: 'o1', name: 'Riley Practice' });
    expect(run.body).not.toHaveProperty('practice');
    expect(within(run.form).queryByText(/practice person/i)).toBeNull();
  });
});
