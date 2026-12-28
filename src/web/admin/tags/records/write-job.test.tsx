import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json } from '@/web/lib/test-utils.tsx';
import { bodyOf, openKeys, posted } from '../../scanning/tags/keysets/test-fixtures.tsx';

const devices = '/api/v1/nfc/tag-devices';
const jobs = '/api/v1/nfc/tag-jobs';
const writer = {
  id: 'd1',
  name: 'Front desk',
  mode: 'test',
  sessionName: null,
  role: 'desk',
  atDoor: false,
  online: true,
  unavailable: null,
  reportedAt: 1,
  lastUsedAt: null,
  sources: [
    {
      source: 'builtin',
      transport: 'nfc',
      tiers: ['basic'],
      lockable: true,
      program: true,
      holdVerified: true,
    },
  ],
};
const job = {
  id: '01900000-0000-7000-8000-000000000123',
  kind: 'write',
  compact: true,
  mode: 'test',
  state: 'pending',
  deviceId: 'd1',
  deviceName: 'Front desk',
  passId: 'p1',
  passTitle: null,
  tagId: null,
  binding: 'pass',
  lock: 'none',
  targetCount: 1,
  doneCount: 0,
  tagHint: null,
  createdAt: 1,
  expiresAt: 90001,
  shownAt: null,
  lastDeviceAt: null,
  endedAt: null,
  endedBy: null,
  errorCode: null,
  lastItem: null,
  takeOver: false,
};

afterEach(() => {
  act(() => resetModeForTests());
  vi.restoreAllMocks();
});

async function open(result: object = job) {
  const user = userEvent.setup();
  act(() => setMode('test'));
  const { fetchMock } = await openKeys([], {
    [devices]: () =>
      json({
        items: [
          writer,
          { ...writer, id: 'd2', name: 'Other mode', mode: 'live' },
          { ...writer, id: 'd3', name: 'Busy', unavailable: 'busy' },
          {
            ...writer,
            id: 'd4',
            name: 'External',
            sources: [{ ...writer.sources[0], source: 'reader', transport: 'usb' }],
          },
        ],
        nextCursor: null,
      }),
    [jobs]: () => json(result, 201),
  });
  await user.click(await screen.findByRole('button', { name: 'Offline records' }));
  await user.click(await screen.findByRole('button', { name: 'Prepare Basic write' }));
  const scanner = await screen.findByRole('combobox', { name: 'Scanner' });
  await waitFor(() => expect(scanner).toBeEnabled());
  await user.click(scanner);
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.click(screen.getByRole('option', { name: 'Front desk' }));
  return { user, fetchMock };
}

it('creates only a pass-scoped Test write, copies its ID and returns to the original issuer file flow', async () => {
  const { user, fetchMock } = await open();
  const create = screen.getByRole('button', { name: 'Create write job' });
  await user.click(create);
  expect(posted(fetchMock, jobs)).toHaveLength(0);
  await user.type(screen.getByRole('textbox', { name: 'Test pass ID' }), ' p1 ');
  await user.click(create);
  const copy = await screen.findByRole('button', { name: 'Copy ID' });
  await user.click(copy);
  expect(await navigator.clipboard.readText()).toBe(job.id);
  const calls = posted(fetchMock, jobs);
  expect(calls).toHaveLength(1);
  expect(String(calls[0]?.[0])).toContain('orgId=o1');
  expect(bodyOf(calls[0])).toEqual({
    kind: 'write',
    compact: true,
    passId: 'p1',
    deviceId: 'd1',
    binding: 'pass',
    lock: 'none',
  });
  expect(posted(fetchMock, '/api/v1/nfc/record-catalogs/issue')).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Choose issuer file' }));
  expect(await screen.findByRole('dialog', { name: 'Offline records' })).toBeVisible();
  expect(document.body).not.toHaveTextContent(job.id);
});

it.each([
  ['a different pass', { ...job, passId: 'p2' }],
  ['a regular write', { ...job, compact: undefined }],
  ['an earlier record', { ...job, recordId: 'a'.repeat(64) }],
] as const)(
  'refuses the job ID for %s and clears the draft before Live',
  async (_reason, result) => {
    const { user, fetchMock } = await open(result);
    await user.type(screen.getByRole('textbox', { name: 'Test pass ID' }), 'p1');
    await user.click(screen.getByRole('button', { name: 'Create write job' }));
    expect(await screen.findByText('Check the write job before continuing.')).toBeVisible();
    expect(document.body).not.toHaveTextContent(job.id);
    act(() => setMode('live'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posted(fetchMock, jobs)).toHaveLength(1);
  },
);
