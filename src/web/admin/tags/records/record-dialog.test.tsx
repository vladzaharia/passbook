import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/web/lib/api.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { dismissStepUp, stepUpState } from '@/web/lib/step-up.ts';
import { json } from '@/web/lib/test-utils.tsx';
import { bodyOf, openKeys, posted, reader } from '../../scanning/tags/keysets/test-fixtures.tsx';
import { INVALID_FILE, readManifest, submitManifest, taskOf } from './manifest.ts';

const scope = { orgId: 'o1', mode: 'test', profile: 'basic', audience: 'rink', epoch: 1 };
const batch = {
  scope,
  jobId: 'refresh',
  bindingId: 'slot-11',
  step: 1,
  kid: 0,
  uid: '04aa0000000001',
  layout: { chip: 'ntag213', linkBytes: 45, preservedBytes: 5, availableBytes: 144 },
  subjects: [
    {
      bindingId: 'slot-11',
      assignmentId: 'a1',
      assignmentGeneration: 1,
      credentialId: 'pass1',
      ownerGeneration: 1,
      credentialGeneration: 1,
      units: [{ catalog: 1, product: 1, unit: 2, startHours: 0, durationHours: 4 }],
    },
  ],
};
const trust = {
  scope,
  keys: ['record', 'catalog', 'snapshot'].map((purpose, kid) => ({
    purpose,
    kid,
    signerRef: `issuer-${kid}`,
    publicKey: `B${'0'.repeat(86)}`,
    validFrom: 1800000000000,
    validUntil: 1800003600000,
    retireAfter: 1800007200000,
  })),
};
const id = '01900000-0000-7000-8000-000000000123';
const url = '/api/v1/nfc/record-catalogs';

function file(data: unknown) {
  const text = typeof data === 'string' ? data : JSON.stringify(data);
  const f = new File([text], 'record.json', { type: 'application/json' });
  Object.defineProperty(f, 'text', { value: async () => text });
  return f;
}
afterEach(() => {
  dismissStepUp();
  act(() => resetModeForTests());
  vi.restoreAllMocks();
});

async function open() {
  const user = userEvent.setup();
  act(() => setMode('test'));
  const rendered = await openKeys([], {
    [`${url}/issue`]: () => json({ recordId: '0'.repeat(64) }),
  });
  await user.click(await screen.findByRole('button', { name: 'Offline records' }));
  const dialog = await screen.findByRole('dialog', { name: 'Offline records' });
  const upload = (data: unknown) =>
    user.upload(dialog.querySelector('input[type="file"]') as HTMLElement, file(data));
  return { ...rendered, dialog, user, upload };
}

it('keeps the issuer out of Live and away from staff without organization management', async () => {
  const page = await openKeys([]);
  expect(screen.queryByRole('button', { name: 'Offline records' })).toBeNull();
  page.unmount();
  act(() => setMode('test'));
  await openKeys([], {}, '', reader);
  expect(screen.queryByRole('button', { name: 'Offline records' })).toBeNull();
});
it('reviews the selected stock job before posting it, without revealing its UID, assignment or credential', async () => {
  const { user, dialog, upload, fetchMock } = await open();
  await upload(batch);
  await within(dialog).findByText('Sign record');
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  await within(dialog).findByText('NTAG213');
  expect(dialog).toHaveTextContent('1 item · 88 B');
  expect(dialog).not.toHaveTextContent(batch.uid);
  expect(dialog).not.toHaveTextContent('slot-11');
  expect(dialog).not.toHaveTextContent('pass1');
  expect(posted(fetchMock, `${url}/issue`)).toHaveLength(0);
  await user.click(within(dialog).getByRole('button', { name: 'Sign record' }));
  await screen.findByText('Record signed');
  const calls = posted(fetchMock, `${url}/issue`);
  expect(calls).toHaveLength(1);
  expect(bodyOf(calls[0])).toEqual(batch);
  expect(document.body).not.toHaveTextContent(batch.uid);
});
it('does not expose invalid file data or leave it pending when switching mode', async () => {
  const { dialog, upload, fetchMock } = await open();
  await upload({ ...batch, unknown: 'private sample' });
  expect(await within(dialog).findByText(INVALID_FILE)).toBeVisible();
  expect(dialog).not.toHaveTextContent('private sample');
  await upload(batch);
  await within(dialog).findByText('Sign record');
  act(() => setMode('live'));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Offline records' })).toBeNull());
  expect(posted(fetchMock, `${url}/issue`)).toHaveLength(0);
});

it('rejects oversized images, other organizations, extra key material and tampering before a request', async () => {
  const bad = [
    { ...batch, scope: { ...scope, orgId: 'o2' } },
    { ...batch, layout: { ...batch.layout, availableBytes: 496 } },
    { ...trust, keys: trust.keys.map((k) => ({ ...k, private: 'private sample' })) },
    { proposal: trust, revision: { id, digest: '1'.repeat(64), state: 'pending' } },
    { proposal: trust, revision: { id: '..', digest: '1'.repeat(64), state: 'pending' } },
  ];
  for (const input of bad)
    await expect(readManifest('o1', file(input))).rejects.toThrow(INVALID_FILE);
});
it('sends only the expected digest to approve a revision and keeps the block action distinct', async () => {
  setMode('test');
  const d = await readManifest('o1', file(trust));
  if ('issue' in d) throw new Error('Expected a trust proposal.');
  const pending = { id, digest: d.digest, state: 'pending' };
  const signal = new AbortController().signal;
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce(pending)
    .mockResolvedValueOnce({ ...pending, state: 'approved' })
    .mockResolvedValueOnce({ ...pending, state: 'compromised' });
  const first = await submitManifest('o1', d, signal);
  if (first.state !== 'pending' || !first.file) throw new Error('Expected reviewer file.');
  const review = await readManifest('o1', file(first.file));
  expect(taskOf(review)).toBe('Approve keys');
  const done = await submitManifest('o1', review, signal);
  expect(post).toHaveBeenNthCalledWith(
    2,
    `${url}/trust/${id}/approve`,
    expect.anything(),
    { orgId: 'o1', digest: d.digest },
    { signal },
  );
  if (done.state !== 'approved' || !done.file) throw new Error('Expected approved receipt.');
  const stop = await readManifest('o1', file(done.file));
  expect(taskOf(stop)).toBe('Block keys');
  await submitManifest('o1', stop, signal);
  expect(post.mock.calls[2]?.[0]).toBe(`${url}/trust/${id}/compromise`);
  setMode('live');
  await expect(submitManifest('o1', stop, signal)).rejects.toThrow();
  expect(post).toHaveBeenCalledTimes(3);
});
it('does not put an issuer file into a step-up retry or run it on a later visit', async () => {
  const { user, dialog, upload } = await open();
  await upload(batch);
  await within(dialog).findByText('Sign record');
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  const post = vi.spyOn(api, 'post').mockRejectedValueOnce({ code: 'STEP_UP_REQUIRED' });
  await user.click(await within(dialog).findByRole('button', { name: 'Sign record' }));
  await waitFor(() => expect(stepUpState().phase).toBe('asked'));
  expect(stepUpState().retry).toBeUndefined();
  expect(JSON.stringify(stepUpState())).not.toContain(batch.uid);
  act(() => setMode('live'));
  expect(post).toHaveBeenCalledOnce();
});

it('requires explicit confirmation before blocking approved keys', async () => {
  const d = await readManifest('o1', file(trust));
  if ('issue' in d) throw new Error('Expected policy.');
  const revision = { id, digest: d.digest, state: 'approved' };
  const { user, dialog, upload } = await open();
  await upload({ revision, proposal: trust });
  await within(dialog).findByText('Block keys');
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  const b = await within(dialog).findByRole('button', { name: 'Block keys' });
  expect(b).toHaveAttribute('aria-disabled', 'true');
  const post = vi.spyOn(api, 'post').mockResolvedValueOnce({ ...revision, state: 'compromised' });
  await user.click(within(dialog).getByRole('checkbox', { name: 'Block this key set' }));
  expect(post).not.toHaveBeenCalled();
  await user.click(b);
  expect(await screen.findByText('Keys blocked')).toBeVisible();
  expect(post).toHaveBeenCalledOnce();
});
