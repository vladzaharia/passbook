import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { trustedWorkerUrl } from '@/web/lib/trusted-worker-url.ts';
import { Button } from '@/web/ui/index.ts';
import pdfUrl from './decode.worker.ts?worker&url';
import { capturedDocument, type DocumentRead } from './document-read.ts';

function frame(video: HTMLVideoElement, passport = false) {
  const width = video.videoWidth;
  const height = passport ? Math.round(video.videoHeight / 3) : video.videoHeight;
  const pixels = width * height;
  if (!pixels || pixels > 12_000_000) return null;
  // Fit the middle third to the passport worker's limit before allocating a canvas.
  const scale = passport && pixels > 2_000_000 ? Math.sqrt(2_000_000 / pixels) : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(height * scale);
  try {
    const context = canvas.getContext('2d');
    if (!context) return null;
    if (passport) {
      const top = Math.round((video.videoHeight - height) / 2);
      context.drawImage(video, 0, top, width, height, 0, 0, canvas.width, canvas.height);
    } else context.drawImage(video, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function Capture({
  verify,
  onDocument,
  onClose,
  needsDate = true,
  printed,
  passportWorker,
}: {
  verify: () => Promise<boolean>;
  onDocument: (read: DocumentRead) => void;
  onClose: () => void;
  needsDate?: boolean;
  printed?: string;
  passportWorker?: Worker;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const media = useRef<MediaStream | null>(null);
  const worker = useRef<Worker | null>(null);
  const timeout = useRef<number | undefined>(undefined);
  const waiting = useRef<{ id: number; first?: ImageData; frameNumber?: number } | null>(null);
  const [stage, setStage] = useState<'starting' | 'ready' | 'reading' | 'failed'>('starting');

  const stop = useCallback(() => {
    const preview = video.current;
    if (waiting.current) {
      preview?.cancelVideoFrameCallback(waiting.current.id);
      waiting.current.first?.data.fill(0);
      waiting.current = null;
    }
    for (const track of media.current?.getTracks() ?? []) track.stop();
    media.current = null;
    if (preview) preview.srcObject = null;
    window.clearTimeout(timeout.current);
    worker.current?.terminate();
    worker.current = null;
  }, []);

  useLayoutEffect(() => {
    let closed = false;
    async function start() {
      try {
        const allowed = await verify();
        if (closed || !allowed || document.hidden || (printed !== undefined && !passportWorker)) {
          if (!closed) setStage('failed');
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (closed || !video.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        media.current = stream;
        video.current.srcObject = stream;
        await video.current.play();
        if (!closed) setStage('ready');
      } catch {
        if (!closed) {
          stop();
          setStage('failed');
        }
      }
    }
    void start();
    return () => {
      closed = true;
      stop();
    };
  }, [stop, verify, printed, passportWorker]);

  function decode(first: ImageData, second?: ImageData) {
    const failed = () => {
      stop();
      setStage('failed');
    };
    try {
      stop();
      setStage('reading');
      const decoder =
        printed !== undefined
          ? passportWorker
          : new Worker(trustedWorkerUrl(pdfUrl), { type: 'module' });
      if (!decoder) throw new Error('Missing passport detector.');
      worker.current = decoder;
      timeout.current = window.setTimeout(failed, 8000);
      decoder.onerror = failed;
      decoder.onmessageerror = failed;
      decoder.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (worker.current !== decoder) return;
        stop();
        const document = capturedDocument(data, printed, needsDate);
        if (!document) return failed();
        onDocument(document);
      };
      if (second && printed !== undefined)
        decoder.postMessage({ frames: [first, second], printed }, [
          first.data.buffer,
          second.data.buffer,
        ]);
      else decoder.postMessage(first, [first.data.buffer]);
    } catch {
      first.data.fill(0);
      second?.data.fill(0);
      failed();
    }
  }

  function read() {
    const preview = video.current;
    if (!preview || stage !== 'ready') return;
    const failed = () => {
      stop();
      setStage('failed');
    };
    try {
      if (printed === undefined) {
        const image = frame(preview);
        if (!image) return failed();
        return decode(image);
      }
      setStage('reading');
      timeout.current = window.setTimeout(failed, 3000);
      // The frame visible at click time may still be awaiting its presentation callback.
      const next: VideoFrameRequestCallback = (_, { presentedFrames }) => {
        const pending = waiting.current;
        if (!pending || video.current !== preview) return;
        try {
          if (
            !Number.isSafeInteger(presentedFrames) ||
            (pending.frameNumber !== undefined && presentedFrames <= pending.frameNumber)
          )
            return failed();
          const image = frame(preview, true);
          if (!image) return failed();
          if (!pending.first) {
            pending.first = image;
            pending.frameNumber = presentedFrames;
            pending.id = preview.requestVideoFrameCallback(next);
            return;
          }
          waiting.current = null;
          decode(pending.first, image);
        } catch {
          failed();
        }
      };
      waiting.current = { id: preview.requestVideoFrameCallback(next) };
    } catch {
      failed();
    }
  }

  return (
    <div className="grid gap-2">
      <div className="relative mx-auto w-fit max-w-full">
        <video
          ref={video}
          className="h-auto max-h-[50dvh] w-auto max-w-full rounded-md bg-black"
          playsInline
          muted
          hidden={stage === 'failed'}
        />
        {printed !== undefined && stage === 'ready' && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-1/3 h-1/3 rounded-sm border-2 border-white"
          />
        )}
      </div>
      {stage === 'failed' && (
        <span role="alert">Couldn’t read the document. Try again or enter it manually.</span>
      )}
      <div className="flex flex-wrap gap-2">
        {stage !== 'failed' && (
          <Button onClick={read} disabled={stage !== 'ready'} loading={stage === 'reading'}>
            {printed !== undefined ? 'Check passport lines' : 'Read barcode'}
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>
          {stage === 'failed' ? 'Enter manually' : 'Close camera'}
        </Button>
      </div>
    </div>
  );
}
