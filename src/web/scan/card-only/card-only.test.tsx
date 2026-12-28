import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { CardOnlyNotice } from '../../../shared/contracts/scan-card-only.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { createInputClaims } from '../input/claim.ts';
import { codeOf } from '../kiosk/screens/use-kiosk-input.ts';
import { CardOnlyDesk } from './card-only-desk.tsx';
import { CardOnlyForm } from './card-only-form.tsx';

const uid = '04aabbccddee01';
const read = {
  method: 'nfc' as const,
  tag: { uid, tech: 'unknown' as const, source: 'reader' as const },
};
const notice: CardOnlyNotice = {
  recipient: 'Arc',
  caseId: 'case',
  presentation: 'fresh',
  purpose: 'day_pass_eligibility',
  outputs: ['full_name'],
  hint: '4821',
  expiresAt: Date.now() + 60000,
  revision: 1,
};

it('clears the blank form on card replacement and only accepts volunteered selections', () => {
  const onSave = vi.fn();
  const onCancel = vi.fn();
  const page = render(<CardOnlyForm notice={notice} onSave={onSave} onCancel={onCancel} />);
  expect(screen.getByRole('button', { name: 'Save for card 4821' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByRole('checkbox')).toBeChecked();
  expect(screen.getByRole('button', { name: 'Save for card 4821' })).toBeDisabled();
  page.rerender(
    <CardOnlyForm
      notice={{ ...notice, presentation: 'new', hint: '6672' }}
      onSave={onSave}
      onCancel={onCancel}
    />,
  );
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Save for card 6672' })).toBeDisabled();
  fireEvent(window, new Event('pagehide'));
  expect(onCancel).toHaveBeenCalledTimes(1);
});

it('never turns a bare UID into a public kiosk code or keyboard fallback', () => {
  expect(codeOf(read, ['https://scan.test'])).toBeNull();
  expect(codeOf({ method: 'camera', code: 'PASS1' }, ['https://scan.test'])).toBe('PASS1');
});

it('requires the fresh physical read, releases the input before admitting and clears the local display', async () => {
  const claims = createInputClaims({
    origins: [],
    ids: { id: () => 'fresh' },
    clock: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    },
  });
  const api = {
    previewCardOnly: vi.fn(async () => ({ ...notice, existing: true })),
    viewCardOnly: vi.fn(async () => ({
      step: 'display',
      receiptId: 'view',
      values: { full_name: 'Sample A' },
      expiresAt: Date.now() + 15000,
    })),
    outcomeCardOnly: vi.fn(async () => ({ step: 'continue', continuation: 'receipt' })),
  };
  const finish = vi.fn(() => expect(claims.held()).toBe(false));
  render(
    <CardOnlyDesk
      api={api as unknown as ScanApi}
      claims={claims}
      scope={{
        caseId: 'case',
        presentationId: 'proof',
        revision: 1,
        expiresAt: Date.now() + 60000,
      }}
      actionId="check_in"
      onFinish={finish}
    />,
  );
  claims.route({ method: 'camera', code: 'PASS1' });
  expect(api.previewCardOnly).not.toHaveBeenCalled();
  claims.route(read);
  expect(await screen.findByText('Sample A')).toBeVisible();
  expect(api.previewCardOnly).toHaveBeenCalledWith(
    expect.objectContaining({ evidence: { kind: 'basic', uid } }),
    expect.any(AbortSignal),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Matched' }));
  await waitFor(() =>
    expect(finish).toHaveBeenCalledWith({ step: 'continue', continuation: 'receipt' }),
  );
  expect(screen.queryByText('Sample A')).toBeNull();
  claims.dispose();
});
it('keeps the approval capture until the visit closes without requesting a third tap', async () => {
  const claims = createInputClaims({
    origins: [],
    ids: { id: () => 'visit' },
    clock: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    },
  });
  const release = claims.acquire('presentation', { read: () => {} });
  const api = {
    previewCardOnly: vi.fn(async () => ({ ...notice, existing: false })),
    reservePresentation: vi.fn(),
    saveCardOnly: vi.fn(),
  };
  const finish = vi.fn();
  const { unmount } = render(
    <CardOnlyDesk
      claims={claims}
      api={api as unknown as ScanApi}
      confirmedTap={{ presentation: 'signed', idempotencyKey: 'manager' }}
      scope={{
        caseId: 'case',
        presentationId: 'proof',
        revision: 1,
        expiresAt: Date.now() + 60000,
      }}
      actionId="check_in"
      onFinish={finish}
    />,
  );
  expect(await screen.findByRole('button', { name: 'Save for card 4821' })).toBeDisabled();
  expect(api.previewCardOnly).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      idempotencyKey: 'manager',
      evidence: { kind: 'sun', presentation: 'signed' },
    }),
    expect.any(AbortSignal),
  );
  expect(claims.route(read)).toBe(true);
  expect(api.reservePresentation).not.toHaveBeenCalled();
  expect(api.saveCardOnly).not.toHaveBeenCalled();
  unmount();
  expect(claims.held()).toBe(true);
  release?.();
  claims.dispose();
});
