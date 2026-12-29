import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { sessionBody, sessionDraft } from './draft.ts';
import { SessionFields } from './session-fields.tsx';
import { managedSession } from './test-fixtures.ts';
import { renderRouted } from './test-router.tsx';

vi.mock('../check-in-fields.tsx', () => ({ CheckInFields: () => null }));
vi.mock('./session-offline-fields.tsx', () => ({ SessionOfflineFields: () => null }));

installDomShims();
afterEach(() => resetModeForTests());

function Admission() {
  const [draft, setDraft] = useState(() => sessionDraft(managedSession));
  return (
    <>
      <SessionFields
        step="rules"
        draft={draft}
        set={(patch) => setDraft((d) => ({ ...d, ...patch }))}
      />
      <output>{JSON.stringify(sessionBody(draft).settings)}</output>
    </>
  );
}

it('offers and saves confirmation in Test admission settings', async () => {
  setMode('test');
  await renderRouted(<Admission />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Basic confirmation' }));
  await user.click(screen.getByRole('option', { name: 'None' }));
  expect(JSON.parse(screen.getByRole('status').textContent ?? '{}').tags).toMatchObject({
    confirmBasic: 'none',
  });
});

it('does not offer confirmation on Live admission settings', async () => {
  await renderRouted(<Admission />);
  expect(screen.queryByRole('combobox', { name: 'Basic confirmation' })).toBeNull();
});
