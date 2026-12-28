import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { sessionBody, sessionDraft } from '../sessions/draft.ts';
import { managedSession } from '../sessions/test-fixtures.ts';
import { scannerFixture } from '../test-fixtures.ts';
import { BasicConfirmation, basicConfirmation } from './basic-confirmation.tsx';
import { draftOf, type ScannerDraft, settingsOf } from './scanner-draft.ts';

installDomShims();

const tags = {
  assign: 'manager' as const,
  assignAll: 'never' as const,
  types: ['standard'],
  chooseSeconds: 10 as const,
  offlineRecordMaxAge: 30 as const,
  confirmBasic: 'manager' as const,
};

it('preserves tag rules in both settings bodies, including when choosing Default', () => {
  const scanner = draftOf(scannerFixture({ settings: { ...scannerFixture().settings, tags } }));
  const session = sessionDraft({
    ...managedSession,
    settings: { ...managedSession.settings, tags },
  });
  expect(settingsOf(scanner).tags).toEqual(tags);
  expect(sessionBody(session).settings.tags).toEqual(tags);
  const changed = basicConfirmation(tags, 'none');
  expect(settingsOf({ ...scanner, tags: changed }).tags).toEqual({ ...tags, confirmBasic: 'none' });
  const cleared = basicConfirmation(changed, 'default');
  const { confirmBasic: _confirmBasic, ...rest } = tags;
  expect(sessionBody({ ...session, tags: cleared }).settings.tags).toEqual(rest);
  expect(basicConfirmation(undefined, 'default')).toBeUndefined();
  expect(basicConfirmation(undefined, 'staff')).toEqual({
    assign: 'desk',
    assignAll: 'manager',
    confirmBasic: 'staff',
  });
});

it('offers the four choices without changing the other tag rules', async () => {
  function Harness() {
    const [current, set] = useState<ScannerDraft['tags']>(tags);
    return (
      <>
        <BasicConfirmation tags={current} onChange={set} />
        <output>{JSON.stringify(current)}</output>
      </>
    );
  }
  render(<Harness />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Basic confirmation' }));
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Default',
    'Staff',
    'Manager',
    'None',
  ]);
  await user.click(screen.getByRole('option', { name: 'None' }));
  expect(JSON.parse(screen.getByRole('status').textContent ?? '{}')).toEqual({
    ...tags,
    confirmBasic: 'none',
  });
});
