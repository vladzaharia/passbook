import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { Capture } from './capture.tsx';
import { ReviewForm } from './review-form.tsx';

installDomShims();
const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (original) Object.defineProperty(navigator, 'mediaDevices', original);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
});

function passportWorker(
  result: 'supported' | 'unsupported' | 'timeout' | 'blocked' | 'error' | 'no frame',
) {
  const factory = vi.fn();
  let worker: Probe;
  class Probe {
    terminate = vi.fn();
    postMessage = vi.fn();
    onmessage: ((event: { data: boolean }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      factory();
      if (result === 'blocked') throw new Error('Blocked worker');
      worker = this;
    }
  }
  vi.stubGlobal('Worker', Probe);
  vi.stubGlobal('HTMLVideoElement', {
    prototype: {
      requestVideoFrameCallback: result === 'no frame' ? undefined : vi.fn(),
      cancelVideoFrameCallback: vi.fn(),
    },
  });
  const answer = () => {
    if (result === 'error') worker?.onerror?.();
    else worker?.onmessage?.({ data: result === 'supported' || result === 'timeout' });
  };
  return {
    get worker() {
      return worker;
    },
    factory,
    answer,
  };
}

async function passportForm() {
  const user = userEvent.setup();
  const submit = vi.fn();
  render(
    <ReviewForm
      request={{
        caseId: 'case',
        revision: 2,
        state: 'pending',
        reviewUntil: 2_000_000_000_000,
        expiresAt: 2_000_000_000_000,
      }}
      userId="holder"
      submit={submit}
      verifyCapture={async () => true}
    />,
  );
  await user.click(screen.getByRole('combobox'));
  await user.click(screen.getByRole('option', { name: 'Passport' }));
  return { user, submit };
}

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
  const view = render(<Capture verify={() => promise} onClose={vi.fn()} onDocument={vi.fn()} />);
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
  const view = render(<Capture verify={async () => true} onClose={vi.fn()} onDocument={vi.fn()} />);
  await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
  view.unmount();
  await act(async () => {
    resolve(stream);
  });
  expect(stop).toHaveBeenCalledTimes(1);
});

it('closes video tracks without emitting a date when the active case is removed', async () => {
  const { stop } = camera();
  const onDocument = vi.fn();
  const view = render(
    <Capture verify={async () => true} onClose={vi.fn()} onDocument={onDocument} />,
  );
  await waitFor(() => expect(screen.getByRole('button', { name: 'Read barcode' })).toBeEnabled());
  view.unmount();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(onDocument).not.toHaveBeenCalled();
});

it.each(['unsupported', 'timeout', 'blocked', 'error', 'no frame'] as const)(
  'keeps the manual path without requesting the camera when the probe is %s',
  async (reason) => {
    const { getUserMedia } = camera();
    const probe = passportWorker(reason);
    const timer = reason === 'timeout' ? vi.spyOn(window, 'setTimeout') : undefined;
    const { submit } = await passportForm();
    if (reason === 'timeout') {
      const deadline = timer?.mock.calls.find(([, ms]) => ms === 3000)?.[0];
      if (typeof deadline !== 'function') throw new Error('Missing probe timeout.');
      act(() => deadline());
    }
    act(probe.answer);
    expect(screen.queryByRole('button', { name: 'Check passport with consent' })).toBeNull();
    expect(screen.getByLabelText('Birth date')).toBeEnabled();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    if (reason === 'no frame') expect(probe.factory).not.toHaveBeenCalled();
    else if (reason !== 'blocked') {
      expect(probe.worker.postMessage).toHaveBeenCalledExactlyOnceWith('probe');
      expect(probe.worker.terminate).toHaveBeenCalledOnce();
    }
  },
);

it('keeps manual passport review available after permission denial without approving anything', async () => {
  const { getUserMedia } = camera();
  const probe = passportWorker('supported');
  getUserMedia.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
  const { user, submit } = await passportForm();
  const printed = '2000-02-29';
  act(probe.answer);
  expect(probe.worker.postMessage).toHaveBeenCalledExactlyOnceWith('probe');
  expect(getUserMedia).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Birth date'), { target: { value: printed } });
  await user.click(screen.getByRole('button', { name: 'Check passport with consent' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Couldn’t read the document. Try again or enter it manually.',
  );
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Enter manually' }));
  expect(screen.getByLabelText('Birth date')).toHaveValue(printed);
  const approve = screen.getByRole('button', { name: 'Approve' });
  expect(approve).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Evidence valid until (UTC)'), {
    target: { value: '2030-12-01' },
  });
  await user.click(screen.getByLabelText('I matched the holder to this account'));
  expect(approve).toBeDisabled();
  await user.click(screen.getByLabelText('I checked the original and its printed date'));
  expect(submit).not.toHaveBeenCalled();
  await user.click(approve);
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    expectedUserId: 'holder',
    expectedRevision: 2,
    decision: 'approve',
    source: 'passport',
    observedDate: printed,
    evidenceExpiresAt: Date.parse('2030-12-01T00:00:00Z'),
    holderMatched: true,
    originalReviewed: true,
  });
});
