import { expect, it, vi } from 'vitest';
import { captureSharingFragment, takeSharingCode } from './sharing-code.ts';

const code = 'a'.repeat(43);
function capture(hash: string, path = '/account') {
  const history = { replaceState: vi.fn(), state: { id: 1 } };
  captureSharingFragment({
    location: { pathname: path, search: '?verified=true', hash } as Location,
    history: history as unknown as History,
  });
  return history.replaceState;
}
it('strips before login, separates the two purposes, and hands the code over only once', () => {
  const replace = capture(`#visit=${code}`);
  expect(replace).toHaveBeenCalledExactlyOnceWith({ id: 1 }, '', '/account?verified=true');
  expect(takeSharingCode('desk')).toBeNull();
  expect(takeSharingCode('visit')).toBe(code);
  expect(takeSharingCode('visit')).toBeNull();
  capture(`#desk=${code}`);
  expect(takeSharingCode('desk')).toBe(code);
});
it('rejects repeated, mixed, short and off-route codes without changing other anchors', () => {
  for (const value of [
    '#visit=bad',
    `#visit=${code}&desk=${code}`,
    `#visit=${code}&visit=${code}`,
  ]) {
    expect(capture(value)).toHaveBeenCalledOnce();
    expect(takeSharingCode('visit')).toBeNull();
  }
  expect(capture(`#desk=${code}`, '/login')).toHaveBeenCalledOnce();
  expect(takeSharingCode('desk')).toBeNull();
  expect(capture('#security')).not.toHaveBeenCalled();
});

it('persists only a valid receipt through reload and consumes it once', async () => {
  const { takeReceiptEntry } = await import('./receipt-entry.ts');
  capture(`#receipt=${'a'.repeat(32)}`);
  expect(takeReceiptEntry()).toBe('a'.repeat(32));
  expect(takeReceiptEntry()).toBeNull();
  capture(`#receipt=${'A'.repeat(32)}`);
  expect(takeReceiptEntry()).toBeNull();
  capture(`#receipt=${'a'.repeat(32)}&desk=${code}`);
  expect(takeReceiptEntry()).toBeNull();
});
it('discards an expired receipt', async () => {
  const { takeReceiptEntry } = await import('./receipt-entry.ts');
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  capture(`#receipt=${'b'.repeat(32)}`);
  now.mockReturnValue(121000);
  expect(takeReceiptEntry()).toBeNull();
  now.mockRestore();
});
