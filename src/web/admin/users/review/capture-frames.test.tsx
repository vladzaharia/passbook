import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { Capture } from './capture.tsx';

installDomShims();
const printed = '2000-02-29';
const result = {
  kind: 'passport',
  birthDate: printed,
  issuingCountry: 'CAN',
  fields: [{ code: 'issuer', label: 'Issuer', value: 'CAN' }],
};
const mediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');

afterEach(() => {
  vi.restoreAllMocks();
  if (mediaDevices) Object.defineProperty(navigator, 'mediaDevices', mediaDevices);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
});

async function startCapture(videoWidth = 640, videoHeight = 480) {
  const stop = vi.fn();
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) },
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const frames: ImageData[] = [];
  const context = {
    drawImage: vi.fn(),
    getImageData: (_x: number, _y: number, width: number, height: number) => {
      const data = new Uint8ClampedArray(width * height * 4).fill(frames.length + 1);
      const frame = { width, height, data, colorSpace: 'srgb' } as ImageData;
      frames.push(frame);
      return frame;
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  const worker = { postMessage: vi.fn(), terminate: vi.fn() } as unknown as Worker;
  const onDocument = vi.fn();
  const view = render(
    <Capture
      verify={async () => true}
      onDocument={onDocument}
      onClose={onClose}
      printed={printed}
      passportWorker={worker}
    />,
  );
  function onClose() {
    view.unmount();
  }
  const video = view.container.querySelector('video');
  if (!video) throw new Error('Missing camera preview.');
  const callbacks: VideoFrameRequestCallback[] = [];
  const cancel = vi.fn();
  Object.defineProperties(video, {
    videoWidth: { value: videoWidth },
    videoHeight: { value: videoHeight },
    requestVideoFrameCallback: {
      value: (callback: VideoFrameRequestCallback) => callbacks.push(callback),
    },
    cancelVideoFrameCallback: { value: cancel },
  });
  const check = screen.getByRole('button', { name: 'Check passport lines' });
  await waitFor(() => expect(check).toBeEnabled());
  fireEvent.click(check);
  expect(frames).toHaveLength(0);

  function present(id: number, presentedFrames: number) {
    const callback = callbacks[id - 1];
    if (!callback) throw new Error('Missing requested video frame.');
    act(() => {
      callback(0, {
        width: videoWidth,
        height: videoHeight,
        presentedFrames,
        presentationTime: 0,
        expectedDisplayTime: 0,
        mediaTime: 0,
      });
    });
  }

  return { present, cancel, frames, worker, stop, onDocument, video, drawImage: context.drawImage };
}

it('fits the middle third of a 4K feed to the passport worker limit without stretching it', async () => {
  const { present, frames, video, drawImage, worker } = await startCapture(3840, 2160);
  present(1, 17);
  present(2, 18);
  expect(frames).toHaveLength(2);
  for (const { width, height } of frames) {
    expect(width * height).toBeLessThanOrEqual(2_000_000);
    expect(width / height).toBeCloseTo(3840 / 720);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 720, 3840, 720, 0, 0, width, height);
  }
  expect(worker.postMessage).toHaveBeenCalledOnce();
});

it('sends only two successively presented passport crops to the prepared worker', async () => {
  const { present, frames, worker, stop, onDocument } = await startCapture();
  present(1, 17);
  expect(frames).toHaveLength(1);
  expect(worker.postMessage).not.toHaveBeenCalled();
  present(2, 18);
  expect(frames).toHaveLength(2);
  expect(stop).toHaveBeenCalledOnce();
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith(
    { frames, printed },
    frames.map((frame) => frame.data.buffer),
  );
  expect(onDocument).not.toHaveBeenCalled();
  act(() => {
    worker.onmessage?.(new MessageEvent('message', { data: result }));
  });
  expect(onDocument).toHaveBeenCalledExactlyOnceWith(result);
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it.each([17, 16])(
  'falls back immediately when the next frame reports %i after 17',
  async (count) => {
    const { present, frames, worker, stop, onDocument } = await startCapture();
    present(1, 17);
    present(2, count);
    expect(screen.getByRole('alert')).toBeVisible();
    expect(stop).toHaveBeenCalledOnce();
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(onDocument).not.toHaveBeenCalled();
    expect(frames[0]?.data.every((pixel) => pixel === 0)).toBe(true);
  },
);

it.each([0, 1])('cancels the pending callback on dismissal after %i frames', async (received) => {
  const { present, cancel, frames, worker, stop, onDocument } = await startCapture();
  if (received) present(1, 17);
  expect(frames).toHaveLength(received);
  fireEvent.click(screen.getByRole('button', { name: 'Close camera' }));
  expect(cancel).toHaveBeenCalledExactlyOnceWith(received + 1);
  expect(stop).toHaveBeenCalledOnce();
  for (const frame of frames) expect(frame.data.every((pixel) => pixel === 0)).toBe(true);
  present(received + 1, 18);
  expect(frames).toHaveLength(received);
  expect(worker.postMessage).not.toHaveBeenCalled();
  expect(onDocument).not.toHaveBeenCalled();
});
