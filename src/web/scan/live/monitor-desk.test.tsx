import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast as sonner } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScanLiveRow } from '../../../shared/contracts/scan-setups.ts';
import { ThemeProvider } from '../../lib/theme.tsx';
import { Toaster } from '../../ui/toaster.tsx';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { fixtureOutcome } from '../machine/fixture-data.test-support.ts';
import { useLetIn } from './monitor-desk.tsx';

const ID = '01900000-0000-7000-8000-000000000001';
const SCAN = '01900000-0000-7000-8000-0000000000aa';

const refused: ScanLiveRow = {
  id: 'r1',
  at: Date.now(),
  scannerId: ID,
  scannerName: 'Front door',
  passId: '01900000-0000-7000-8000-0000000000bb',
  holder: 'Leo Park',
  photoUrl: null,
  kind: 'refused',
  direction: null,
  label: 'Not accepted',
  presented: true,
  scanId: SCAN,
};

function fakeApi() {
  return {
    override: vi.fn(async () => fixtureOutcome('ok', null, { scanId: SCAN })),
    undo: vi.fn(async () => fixtureOutcome('ok')),
  };
}

function Harness({
  api,
  onDone,
  onUndone,
}: {
  api: ReturnType<typeof fakeApi>;
  onDone: () => void;
  onUndone: () => void;
}) {
  const { letIn, sheet } = useLetIn(api as unknown as ScanApi, onDone, onUndone);
  return (
    <ThemeProvider>
      <button type="button" onClick={() => letIn(refused)}>
        Let in
      </button>
      {sheet}
      <Toaster />
    </ThemeProvider>
  );
}

const mount = (api = fakeApi()) => {
  const onDone = vi.fn();
  const onUndone = vi.fn();
  render(<Harness api={api} onDone={onDone} onUndone={onUndone} />);
  return { api, onDone, onUndone };
};

const submitPin = async () => {
  const form = await screen.findByTestId('scan-approval');
  fireEvent.change(form.querySelector('input') as HTMLInputElement, {
    target: { value: '123456' },
  });
  fireEvent.submit(form);
};

const needsManager = () =>
  fixtureOutcome('heads_up', 'zone_not_included', { overridable: true, approvals: true });

afterEach(() => {
  act(() => {
    sonner.dismiss();
  });
  vi.restoreAllMocks();
});

describe('useLetIn', () => {
  it('lets in once, through the override route', async () => {
    const { api, onDone } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Let in' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(refused, SCAN));
    expect(api.override).toHaveBeenCalledTimes(1);
    expect(api.override).toHaveBeenCalledWith(expect.objectContaining({ overrideOf: SCAN }));
    await screen.findByRole('button', { name: 'Undo' });
  });

  it('asks a Manager PIN and says how many tries are left after a wrong one', async () => {
    const api = fakeApi();
    api.override
      .mockResolvedValueOnce(needsManager())
      .mockRejectedValueOnce(
        new ScanApiError({ status: 400, code: 'PIN_INVALID', fields: { triesLeft: '2' } }),
      );
    mount(api);
    fireEvent.click(screen.getByRole('button', { name: 'Let in' }));
    await submitPin();
    expect(await screen.findByText(/Wrong code\. 2 tries left\./)).toBeInTheDocument();
    expect(api.override).toHaveBeenLastCalledWith(
      expect.objectContaining({ approval: { pin: '123456' } }),
    );
  });

  it('says how long a locked PIN waits', async () => {
    const api = fakeApi();
    api.override
      .mockResolvedValueOnce(needsManager())
      .mockRejectedValueOnce(
        new ScanApiError({ status: 429, code: 'RATE_LIMITED', fields: { pin: 'locked' } }, 120_000),
      );
    mount(api);
    fireEvent.click(screen.getByRole('button', { name: 'Let in' }));
    await submitPin();
    expect(await screen.findByText('Too many tries. Try again in 2 min.')).toBeInTheDocument();
  });

  it('puts the row back when the let-in is undone', async () => {
    const { api, onUndone } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Let in' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.undo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onUndone).toHaveBeenCalledWith(refused));
  });
});
