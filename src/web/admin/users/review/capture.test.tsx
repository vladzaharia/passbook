import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { Capture } from './capture.tsx';

installDomShims();
const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
afterEach(() => {
  vi.restoreAllMocks();
  if (original) Object.defineProperty(navigator, 'mediaDevices', original);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function camera() {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const getUserMedia = vi.fn(async () => stream);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  return { stream, stop, getUserMedia };
}

it('never requests permission when the case has closed during authorization', async () => {
  const { getUserMedia } = camera();
  const { promise, resolve } = deferred<boolean>();
  const view = render(<Capture verify={() => promise} onClose={vi.fn()} onDate={vi.fn()} />);
  view.unmount();
  await act(async () => {
    resolve(true);
  });
  expect(getUserMedia).not.toHaveBeenCalled();
});

it('stops a late camera stream even after leaving the page', async () => {
  const { getUserMedia, stream, stop } = camera();
  const { promise, resolve } = deferred<MediaStream>();
  getUserMedia.mockReturnValueOnce(promise);
  const view = render(<Capture verify={async () => true} onClose={vi.fn()} onDate={vi.fn()} />);
  await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
  view.unmount();
  await act(async () => {
    resolve(stream);
  });
  expect(stop).toHaveBeenCalledTimes(1);
});

it('closes video tracks without emitting a date when the active case is removed', async () => {
  const { stop } = camera();
  const onDate = vi.fn();
  const view = render(<Capture verify={async () => true} onClose={vi.fn()} onDate={onDate} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Read date' })).toBeEnabled());
  view.unmount();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(onDate).not.toHaveBeenCalled();
});
