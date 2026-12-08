import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TAG_KEY_COPY } from '@/shared/copy/tag-job-errors.ts';
import { KEY_UI_COPY as C } from '@/shared/copy/tag-keying-ui.ts';
import { json, problem } from '@/web/lib/test-utils.tsx';
import { keysetFixture } from '../scanning/tags/keysets/test-fixtures.tsx';
import { KeyTagsDialog } from './key-tags-dialog.tsx';
import { calls, page, renderTags } from './test-fixtures.tsx';

afterEach(() => vi.restoreAllMocks());

const source = (keying: boolean | undefined, transport = 'usb') => ({
  source: 'reader',
  transport,
  tiers: ['basic', 'secure'],
  lockable: false,
  program: true,
  holdVerified: true,
  ...(keying === undefined ? {} : { keying }),
});
const device = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  sessionName: null,
  mode: 'live',
  role: 'desk',
  atDoor: false,
  online: true,
  unavailable: null,
  sources: [source(true)],
  reportedAt: 1,
  lastUsedAt: null,
  ...over,
});
const job = (over: Record<string, unknown> = {}) => ({
  id: 'j1',
  kind: 'key',
  state: 'pending',
  mode: 'live',
  deviceId: 'd1',
  deviceName: 'Front desk',
  passId: null,
  passTitle: null,
  tagId: null,
  keysetId: 'k2',
  binding: null,
  lock: 'none',
  targetCount: 1,
  doneCount: 0,
  hints: [],
  tagHint: null,
  createdAt: 1,
  expiresAt: 2,
  shownAt: null,
  lastDeviceAt: null,
  endedAt: null,
  endedBy: null,
  errorCode: null,
  lastItem: null,
  takeOver: false,
  ...over,
});

const handlers = (create: () => Response = () => json(job(), 201)) => ({
  '/api/v1/nfc/keysets': () =>
    page([
      keysetFixture({ id: 'k1', name: 'Staff badges' }),
      keysetFixture({ id: 'k2', name: 'Blank keying', perTag: true, pageKeying: true }),
      keysetFixture({ id: 'k3', name: 'Old', perTag: true, pageKeying: true, disabledAt: 5 }),
    ]),
  '/api/v1/nfc/tag-devices': () =>
    page([
      device('d1', 'Front desk'),
      device('d2', 'Old reader', { sources: [source(undefined)] }),
      device('d3', 'Bluetooth reader', { sources: [source(true, 'bluetooth')] }),
      device('d4', 'Lobby', { unavailable: 'offline', online: false }),
    ]),
  '/api/v1/nfc/tag-jobs': create,
});

describe('Key tags dialog', () => {
  it('lists only page-keying keysets and devices that key on a key transport', async () => {
    const user = userEvent.setup();
    renderTags(<KeyTagsDialog orgId="o1" open onOpenChange={vi.fn()} />, handlers());
    await screen.findByRole('dialog', { name: C.title });
    await waitFor(() => expect(screen.getByRole('combobox', { name: C.keyset })).toBeEnabled());
    await user.click(screen.getByRole('combobox', { name: C.keyset }));
    const keysets = within(await screen.findByRole('listbox'));
    expect(keysets.getByRole('option', { name: 'Blank keying' })).toBeInTheDocument();
    expect(keysets.queryByRole('option', { name: 'Staff badges' })).toBeNull();
    expect(keysets.queryByRole('option', { name: 'Old' })).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('combobox', { name: C.device }));
    const devices = within(await screen.findByRole('listbox'));
    expect(devices.getByRole('option', { name: 'Front desk' })).toBeInTheDocument();
    expect(devices.getByRole('option', { name: /Lobby/ })).toHaveAttribute('aria-disabled', 'true');
    expect(devices.queryByRole('option', { name: /Old reader/ })).toBeNull();
    expect(devices.queryByRole('option', { name: /Bluetooth/ })).toBeNull();
  });

  it('sends a key job for spares with the count, keyset and device', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const { fetchMock } = renderTags(
      <KeyTagsDialog orgId="o1" open onOpenChange={onOpenChange} />,
      handlers(),
    );
    await screen.findByRole('dialog', { name: C.title });
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: C.keyset })).toHaveTextContent('Blank keying'),
    );
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: C.device })).toHaveTextContent('Front desk'),
    );
    await user.click(screen.getByRole('button', { name: 'Increase Tags' }));
    await user.click(screen.getByRole('button', { name: 'Increase Tags' }));
    await user.click(screen.getByRole('button', { name: C.submit }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/tag-jobs')).toHaveLength(1));
    const body = JSON.parse(String(calls(fetchMock, 'POST', '/tag-jobs')[0]?.[1]?.body));
    expect(body).toEqual({
      deviceId: 'd1',
      kind: 'key',
      keysetId: 'k2',
      lock: 'none',
      count: 3,
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('prefills the pass: one tag, bound to it, no count', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderTags(
      <KeyTagsDialog
        orgId="o1"
        open
        onOpenChange={vi.fn()}
        pass={{ passId: 'p1', passTitle: 'Maya Okafor' }}
      />,
      handlers(() => json(job({ passId: 'p1' }), 201)),
    );
    await screen.findByRole('dialog', { name: C.titleForPass });
    expect(screen.getByText('Maya Okafor')).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: C.device })).toHaveTextContent('Front desk'),
    );
    await user.click(screen.getByRole('button', { name: C.submit }));
    await waitFor(() => expect(calls(fetchMock, 'POST', '/tag-jobs')).toHaveLength(1));
    const body = JSON.parse(String(calls(fetchMock, 'POST', '/tag-jobs')[0]?.[1]?.body));
    expect(body).toMatchObject({ kind: 'key', passId: 'p1', binding: 'pass', keysetId: 'k2' });
    expect(body.count).toBeUndefined();
  });

  it('shows the deck copy for a server refusal and stays open', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderTags(
      <KeyTagsDialog orgId="o1" open onOpenChange={onOpenChange} />,
      handlers(() => problem(409, 'TAG_KEY_CAP_REACHED', 'Capped.')),
    );
    await screen.findByRole('dialog', { name: C.title });
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: C.device })).toHaveTextContent('Front desk'),
    );
    await user.click(screen.getByRole('button', { name: C.submit }));
    expect(await screen.findByText(TAG_KEY_COPY.TAG_KEY_CAP_REACHED as string)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});
