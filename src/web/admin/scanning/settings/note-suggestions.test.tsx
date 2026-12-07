import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, renderApp } from '@/web/lib/test-utils.tsx';
import { memoryStorage, northwind, otherHandlers } from '../staff-test-fixtures.ts';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  resetModeForTests();
  vi.unstubAllGlobals();
});

const item = (key: string, value: unknown) => ({
  scope: 'org:o1',
  key,
  value,
  source: 'org',
  updatedAt: null,
  updatedBy: null,
});

describe('Note suggestions', () => {
  it('adds a chip and saves the trimmed list', async () => {
    let put: { values: Record<string, unknown> } | undefined;
    await renderApp('/admin/scanning?tab=settings', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...otherHandlers,
        '/api/v1/scan-staff': () => json({ items: [] }),
        '/api/v1/settings': (_url, init) => {
          const stored = [item('scan.noteSuggestions', ['Late arrival'])];
          if (init?.method !== 'PUT') return json({ items: stored });
          put = JSON.parse(String(init.body));
          return json({
            items: [item('scan.noteSuggestions', put?.values['scan.noteSuggestions'])],
          });
        },
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add suggestion' }));
    await user.type(screen.getByRole('textbox', { name: 'Suggestion 2' }), ' Wrong colour ');
    const save = screen.getAllByRole('button', { name: 'Save' }).at(-1);
    if (!save) throw new Error('No Save button.');
    await user.click(save);
    await waitFor(() =>
      expect(put?.values['scan.noteSuggestions']).toEqual(['Late arrival', 'Wrong colour']),
    );
  });
});
