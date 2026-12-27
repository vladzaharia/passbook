import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { trustedWorkerUrl } from '@/web/lib/trusted-worker-url.ts';
import { Button } from '@/web/ui/index.ts';
import pdfUrl from './decode.worker.ts?worker&url';
import passportUrl from './passport.worker.ts?worker&url';

function frame(video: HTMLVideoElement, passport = false) {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = passport ? Math.round(video.videoHeight / 3) : video.videoHeight;
  try {
    const context = canvas.getContext('2d');
    if (!context || canvas.width * canvas.height > 12_000_000) return null;
    if (passport) {
      const top = Math.round((video.videoHeight - canvas.height) / 2);
      context.drawImage(
        video,
        0,
        top,
        canvas.width,
        canvas.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    } else context.drawImage(video, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function Capture({
  verify,
  onDate,
  onClose,
  printed,
}: {
  verify: () => Promise<boolean>;
  onDate: (date: string) => void;
  onClose: () => void;
  printed?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const media = useRef<MediaStream | null>(null);
  const worker = useRef<Worker | null>(null);
  const timeout = useRef<number | undefined>(undefined);
  const waiting = useRef<{ first: ImageData; id: number } | null>(null);
  const [stage, setStage] = useState<'starting' | 'ready' | 'reading' | 'failed'>('starting');

  const stop = useCallback(() => {
    const preview = video.current;
    if (waiting.current) {
      preview?.cancelVideoFrameCallback(waiting.current.id);
      waiting.current.first.data.fill(0);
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
        if (closed || !allowed || document.hidden) {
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
  }, [stop, verify]);

  function decode(first: ImageData, second?: ImageData) {
    const failed = () => {
      stop();
      setStage('failed');
    };
    try {
      stop();
      setStage('reading');
      const decoder = new Worker(trustedWorkerUrl(printed ? passportUrl : pdfUrl), {
        type: 'module',
      });
      worker.current = decoder;
      timeout.current = window.setTimeout(failed, 8000);
      decoder.onerror = failed;
      decoder.onmessageerror = failed;
      decoder.onmessage = ({ data }: MessageEvent<string | null>) => {
        if (worker.current !== decoder) return;
        stop();
        if (data && (!printed || data === printed)) onDate(data);
        else failed();
      };
      if (second && printed)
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
    let image: ImageData | null = null;
    try {
      image = frame(preview, Boolean(printed));
      if (!image) return failed();
      if (!printed) return decode(image);
      if (!preview.requestVideoFrameCallback) {
        image.data.fill(0);
        return failed();
      }
      setStage('reading');
      timeout.current = window.setTimeout(failed, 3000);
      waiting.current = {
        first: image,
        id: preview.requestVideoFrameCallback(() => {
          if (!waiting.current) return;
          try {
            const second = frame(preview, true);
            if (!second) return failed();
            const waitingFirst = waiting.current.first;
            waiting.current = null;
            decode(waitingFirst, second);
          } catch {
            failed();
          }
        }),
      };
    } catch {
      image?.data.fill(0);
      failed();
    }
  }

  return (
    <div className="grid gap-2">
      <div className="relative">
        <video
          ref={video}
          className="aspect-video w-full rounded-md bg-black object-contain"
          playsInline
          muted
          hidden={stage === 'failed'}
        />
        {printed && stage === 'ready' && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-1/3 h-1/3 rounded-sm border-2 border-white"
          />
        )}
      </div>
      {stage === 'failed' && <span role="alert">Enter the printed date manually.</span>}
      <div className="flex flex-wrap gap-2">
        {stage !== 'failed' && (
          <Button onClick={read} disabled={stage !== 'ready'} loading={stage === 'reading'}>
            {printed ? 'Check passport lines' : 'Read date'}
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>
          Close camera
        </Button>
      </div>
    </div>
  );
}
