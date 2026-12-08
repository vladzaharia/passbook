import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScanDeviceOverrides } from '@/shared/contracts/scanning-sessions.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';

let entitled = false;
vi.mock('./plan-gate.ts', () => ({
  APPROVALS_KEY: 'scanning.approvals',
  useEntitled: () => entitled,
}));

import { nfcReaderOption } from './reader-options.ts';
import { draftOf, settingsOf } from './scanners/scanner-draft.ts';
import { DeviceOverrides } from './sessions/device-overrides.tsx';
import { sessionBody, sessionDraft } from './sessions/draft.ts';
import { managedSession } from './sessions/test-fixtures.ts';

installDomShims();

afterEach(() => {
  entitled = false;
});

const nfcSession = {
  ...managedSession,
  settings: { ...managedSession.settings, reader: 'nfc' as const },
};

describe('NFC reader option', () => {
  it('is plain NFC with the plan and gated without it', () => {
    expect(nfcReaderOption(true)).toEqual({ value: 'nfc', label: 'NFC' });
    const gated = nfcReaderOption(false);
    expect(gated).toMatchObject({ value: 'nfc', disabled: true });
    expect(gated.label).toMatch(/included from/i);
    expect(gated.title).toMatch(/^Included from /);
  });

  it('is offered in the device Reader select only with the entitlement', async () => {
    const open = async () => {
      render(<DeviceOverrides value={{}} onChange={() => {}} session={managedSession} />);
      await userEvent.click(screen.getByRole('combobox', { name: /Reader/ }));
    };
    await open();
    const gated = screen.getByRole('option', { name: /NFC.*included from/i });
    expect(gated).toHaveAttribute('aria-disabled', 'true');
  });

  it('is choosable for an entitled org, and the session label reads NFC', async () => {
    entitled = true;
    const seen: ScanDeviceOverrides[] = [];
    render(<DeviceOverrides value={{}} onChange={(v) => seen.push(v)} session={nfcSession} />);
    await userEvent.click(screen.getByRole('combobox', { name: /Reader/ }));
    expect(screen.getByRole('option', { name: 'Session: NFC' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'NFC' }));
    expect(seen.at(-1)).toEqual({ reader: 'nfc' });
  });
});

describe('Opening and saving keeps reader nfc', () => {
  it('in a session', () => {
    const d = sessionDraft(nfcSession);
    expect(d.reader).toBe('nfc');
    expect(sessionBody(d).settings).toMatchObject({ reader: 'nfc' });
  });

  it('in a scanner', () => {
    const d = draftOf({
      ...(managedSession as never),
      settings: { ...managedSession.settings, reader: 'nfc' },
    } as never);
    expect(d.reader).toBe('nfc');
    expect(settingsOf(d)).toMatchObject({ reader: 'nfc' });
  });
});
