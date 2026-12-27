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
  const replace = capture('#visit=' + code);
  expect(replace).toHaveBeenCalledExactlyOnceWith({ id: 1 }, '', '/account?verified=true');
  expect(takeSharingCode('desk')).toBeNull();
  expect(takeSharingCode('visit')).toBe(code);
  expect(takeSharingCode('visit')).toBeNull();
  capture('#desk=' + code);
  expect(takeSharingCode('desk')).toBe(code);
});
it('rejects repeated, mixed, short and off-route codes without changing other anchors', () => {
  for (const value of [
    '#visit=bad',
    '#visit=' + code + '&desk=' + code,
    '#visit=' + code + '&visit=' + code,
  ]) {
    expect(capture(value)).toHaveBeenCalledOnce();
    expect(takeSharingCode('visit')).toBeNull();
  }
  expect(capture('#desk=' + code, '/login')).toHaveBeenCalledOnce();
  expect(takeSharingCode('desk')).toBeNull();
  expect(capture('#security')).not.toHaveBeenCalled();
});
