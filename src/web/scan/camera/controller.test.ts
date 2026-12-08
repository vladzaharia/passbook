import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCamera, REVIVE_FRAME_MS } from './controller.ts';

const mocks = vi.hoisted(() => ({
  frames: {
    pause: vi.fn(),
    resume: vi.fn(),
    slow: vi.fn(),
    frameCount: vi.fn(() => 0),
    active: vi.fn(() => true),
  },
  decoder: { close: vi.fn() },
  createDecoder: vi.fn(),
  createFrames: vi.fn(),
}));
vi.mock('./decoder.ts', () => ({ createDecoder: mocks.createDecoder }));
vi.mock('./frames.ts', () => ({ createFrames: mocks.createFrames }));
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
function setup(options?: { facing?: 'environment' | 'user' }) {
  const track = {
    readyState: 'live',
    stop: vi.fn(),
    onended: null as (() => void) | null,
    getCapabilities: vi.fn(() => ({ torch: true })),
    applyConstraints: vi.fn(async () => {}),
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  const getUserMedia = vi.fn(async () => stream);
  const enumerateDevices = vi.fn(async () => [] as MediaDeviceInfo[]);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices } });
  const video = { srcObject: null, play: vi.fn(async () => {}) } as unknown as HTMLVideoElement;
  const status = vi.fn();
  const emit = vi.fn();
  const camera = createCamera(
    () => video,
    () => ['qr'],
    emit,
    status,
    options,
  );
  return { camera, video, status, emit, getUserMedia, enumerateDevices, stream, track };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.createDecoder.mockReturnValue(mocks.decoder);
  mocks.createFrames.mockImplementation((_v, _d, _f, _emit, _fail, live) => {
    live();
    return mocks.frames;
  });
});
afterEach(() => vi.unstubAllGlobals());
describe('camera lifecycle', () => {
  it('starts on the back camera, or the front one when asked', async () => {
    const back = setup();
    back.camera.start();
    await flush();
    expect(back.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
    });
    const front = setup({ facing: 'user' });
    front.camera.start();
    await flush();
    expect(front.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 } },
    });
  });

  it('starts and releases every camera resource, with torch and slow controls', async () => {
    const t = setup();
    t.camera.start();
    await flush();
    expect(t.status.mock.calls.flat()).toEqual(['starting', 'live']);
    expect(t.video.srcObject).toBe(t.stream);
    expect(t.camera.hasTorch()).toBe(true);
    expect(await t.camera.toggleTorch()).toBe(true);
    expect(t.track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    t.camera.pause();
    t.camera.resume();
    t.camera.slow();
    expect(mocks.frames.slow).toHaveBeenCalledOnce();
    t.camera.stop();
    expect(t.track.stop).toHaveBeenCalledOnce();
    expect(t.video.srcObject).toBeNull();
    expect(mocks.decoder.close).toHaveBeenCalledOnce();
    expect(await t.camera.toggleTorch()).toBe(false);
  });
  it('refresh looks at the devices again only while a stream is open', async () => {
    const t = setup();
    t.camera.refresh();
    await flush();
    expect(t.getUserMedia).not.toHaveBeenCalled();
    t.camera.start();
    await flush();
    t.camera.refresh();
    await flush();
    expect(t.getUserMedia).toHaveBeenCalledTimes(2);
    expect(t.enumerateDevices).toHaveBeenCalledTimes(2);
  });
  it('keeps a good stream when optional device enumeration fails', async () => {
    const t = setup();
    t.enumerateDevices.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    t.camera.start();
    await flush();
    expect(t.status).toHaveBeenLastCalledWith('live');
    expect(t.camera.hasWide()).toBe(false);
    expect(t.track.stop).not.toHaveBeenCalled();
    t.camera.stop();
  });
  it('falls back to any camera on unsupported constraints, preserving permission failures', async () => {
    const t = setup();
    t.getUserMedia.mockRejectedValueOnce(
      new DOMException('bad constraint', 'OverconstrainedError'),
    );
    t.camera.start();
    await flush();
    expect(t.getUserMedia).toHaveBeenLastCalledWith({ audio: false, video: true });
    expect(t.status).toHaveBeenLastCalledWith('live');
    t.camera.stop();
  });
  it.each(['NotAllowedError', 'SecurityError', 'NotFoundError'])(
    'classifies %s and permits a retry',
    async (name) => {
      const t = setup();
      t.getUserMedia.mockRejectedValueOnce(new DOMException('camera error', name));
      t.camera.start();
      await flush();
      expect(t.status).toHaveBeenLastCalledWith(
        name === 'NotFoundError' ? 'unavailable' : 'blocked',
      );
      expect(t.getUserMedia).toHaveBeenCalledOnce();
      t.camera.start();
      await flush();
      expect(t.status).toHaveBeenLastCalledWith('live');
      t.camera.stop();
    },
  );
  it('stops late permission grants after navigation instead of leaking the camera', async () => {
    const t = setup();
    let grant: ((s: MediaStream) => void) | undefined;
    t.getUserMedia.mockImplementation(
      () =>
        new Promise((r) => {
          grant = r;
        }),
    );
    t.camera.start();
    t.camera.stop();
    grant?.(t.stream);
    await flush();
    expect(t.track.stop).toHaveBeenCalledOnce();
    expect(mocks.createDecoder).not.toHaveBeenCalled();
  });
  it('revive restarts a lost camera, but never a live or a closed one', async () => {
    const t = setup();
    t.camera.revive();
    await flush();
    expect(t.getUserMedia).not.toHaveBeenCalled();
    t.camera.start();
    await flush();
    t.camera.revive();
    await flush();
    expect(t.getUserMedia).toHaveBeenCalledTimes(1);
    t.track.onended?.();
    t.camera.revive();
    await flush();
    expect(t.getUserMedia).toHaveBeenCalledTimes(2);
    t.camera.stop();
    t.camera.revive();
    await flush();
    expect(t.getUserMedia).toHaveBeenCalledTimes(2);
  });
  describe('revive after the tag sheet', () => {
    const started = async () => {
      const t = setup();
      t.camera.start();
      await flush();
      return t;
    };
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    it('restarts an ended track', async () => {
      const t = await started();
      t.track.readyState = 'ended';
      t.camera.revive();
      await flush();
      expect(t.getUserMedia).toHaveBeenCalledTimes(2);
    });
    it('restarts a track that is still muted', async () => {
      const t = await started();
      (t.track as { muted?: boolean }).muted = true;
      t.camera.revive();
      await flush();
      expect(t.getUserMedia).toHaveBeenCalledTimes(2);
    });
    it('restarts when no frame decodes within the window', async () => {
      const t = await started();
      t.camera.revive();
      vi.advanceTimersByTime(REVIVE_FRAME_MS - 1);
      await flush();
      expect(t.getUserMedia).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      await flush();
      expect(t.getUserMedia).toHaveBeenCalledTimes(2);
    });
    it('leaves a camera alone while frames arrive', async () => {
      const t = await started();
      t.camera.revive();
      mocks.frames.frameCount.mockReturnValue(3);
      vi.advanceTimersByTime(REVIVE_FRAME_MS * 2);
      await flush();
      expect(t.getUserMedia).toHaveBeenCalledTimes(1);
      mocks.frames.frameCount.mockReturnValue(0);
    });
    it('leaves a paused frame loop alone', async () => {
      const t = await started();
      mocks.frames.active.mockReturnValue(false);
      t.camera.revive();
      vi.advanceTimersByTime(REVIVE_FRAME_MS * 2);
      await flush();
      expect(t.getUserMedia).toHaveBeenCalledTimes(1);
      mocks.frames.active.mockReturnValue(true);
    });
    it('does not restart when the loop pauses during the window', async () => {
      const t = await started();
      t.camera.revive();
      mocks.frames.active.mockReturnValue(false);
      vi.advanceTimersByTime(REVIVE_FRAME_MS * 2);
      await flush();
      expect(t.getUserMedia).toHaveBeenCalledTimes(1);
      mocks.frames.active.mockReturnValue(true);
    });
    it('does not restart while a start is in flight', async () => {
      const t = await started();
      t.camera.revive();
      t.getUserMedia.mockImplementation(() => new Promise(() => {}));
      t.camera.refresh();
      vi.advanceTimersByTime(REVIVE_FRAME_MS * 2);
      await flush();
      expect(t.getUserMedia).toHaveBeenCalledTimes(2);
    });
    it('does not restart a camera staff turned off', async () => {
      const t = await started();
      t.camera.revive();
      t.camera.stop();
      vi.advanceTimersByTime(REVIVE_FRAME_MS * 2);
      await flush();
      t.camera.revive();
      expect(t.getUserMedia).toHaveBeenCalledTimes(1);
    });
  });
  it('revive does not retry after an unavailable camera or a failed decoder', async () => {
    const t = setup();
    t.getUserMedia.mockRejectedValueOnce(new Error('busy'));
    t.camera.start();
    await flush();
    expect(t.status).toHaveBeenLastCalledWith('unavailable');
    t.camera.revive();
    await flush();
    expect(t.getUserMedia).toHaveBeenCalledTimes(1);
    mocks.createDecoder.mockImplementationOnce(() => {
      throw new Error('Worker unavailable');
    });
    t.camera.start();
    await flush();
    expect(t.status).toHaveBeenLastCalledWith('decoder_failed');
    t.camera.revive();
    await flush();
    expect(t.getUserMedia).toHaveBeenCalledTimes(2);
  });
  it('revive skips a start that is still in flight', async () => {
    const t = setup();
    let grant: ((s: MediaStream) => void) | undefined;
    t.getUserMedia.mockImplementation(
      () =>
        new Promise((r) => {
          grant = r;
        }),
    );
    t.camera.start();
    t.camera.revive();
    await flush();
    expect(t.getUserMedia).toHaveBeenCalledTimes(1);
    grant?.(t.stream);
    await flush();
    expect(t.status).toHaveBeenLastCalledWith('live');
  });
  it('revive does not retry a camera the person blocked', async () => {
    const t = setup();
    t.getUserMedia.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    t.camera.start();
    await flush();
    t.camera.revive();
    await flush();
    expect(t.getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('releases a disconnected camera and can select the front camera to recover', async () => {
    const t = setup();
    t.camera.start();
    await flush();
    t.track.onended?.();
    expect(t.status).toHaveBeenLastCalledWith('unavailable');
    t.camera.choose('front');
    await flush();
    expect(t.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 } },
    });
    expect(t.status).toHaveBeenLastCalledWith('live');
    t.camera.stop();
  });
  it('cleans up decoder initialization and playback failures', async () => {
    const t = setup();
    mocks.createDecoder.mockImplementationOnce(() => {
      throw new Error('Worker unavailable');
    });
    t.camera.start();
    await flush();
    expect(t.status).toHaveBeenLastCalledWith('decoder_failed');
    expect(t.track.stop).toHaveBeenCalledOnce();
    vi.mocked(t.video.play).mockRejectedValueOnce(new DOMException('no video', 'NotReadableError'));
    t.camera.start();
    await flush();
    expect(t.status).toHaveBeenLastCalledWith('unavailable');
  });
  it('survives unsupported capability queries and discovers a wide camera', async () => {
    const t = setup();
    t.enumerateDevices.mockResolvedValue([
      { kind: 'videoinput', deviceId: 'wide', label: 'Back ultra-wide' } as MediaDeviceInfo,
    ]);
    t.track.getCapabilities.mockImplementation(() => {
      throw new Error('Unsupported');
    });
    t.camera.start();
    await flush();
    expect(t.camera.hasTorch()).toBe(false);
    expect(t.camera.hasWide()).toBe(true);
    t.camera.choose('back-wide');
    await flush();
    expect(t.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: { deviceId: { exact: 'wide' }, width: { ideal: 1280 } },
    });
    t.camera.stop();
  });
  it('handles browsers without media devices and video elements that unmount', async () => {
    const t = setup();
    vi.stubGlobal('navigator', {});
    t.camera.start();
    await flush();
    expect(t.status).toHaveBeenLastCalledWith('unavailable');
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: t.getUserMedia } });
    const c = createCamera(
      () => null,
      () => ['qr'],
      t.emit,
      t.status,
    );
    c.start();
    await flush();
    expect(t.track.stop).toHaveBeenCalledOnce();
    expect(t.status).toHaveBeenLastCalledWith('unavailable');
  });
});
