import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/web/ui/index.ts';

function frame(video: HTMLVideoElement) {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  try {
    const context = canvas.getContext('2d');
    if (!context || canvas.width * canvas.height > 12_000_000) return null;
    context.drawImage(video, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function Capture({
  onDate,
  onClose,
}: {
  onDate: (date: string) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const worker = useRef<Worker | null>(null);
  const [stage, setStage] = useState<'starting' | 'ready' | 'reading' | 'failed'>('starting');

  const stop = useCallback(() => {
    const preview = video.current;
    if (preview?.srcObject instanceof MediaStream) {
      for (const track of preview.srcObject.getTracks()) track.stop();
      preview.srcObject = null;
    }
    worker.current?.terminate();
    worker.current = null;
  }, []);

  useLayoutEffect(() => {
    let closed = false;
    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (closed || !video.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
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
  }, [stop]);

  function read() {
    const preview = video.current;
    if (!preview || stage !== 'ready') return;
    const failed = () => {
      stop();
      setStage('failed');
    };
    try {
      const image = frame(preview);
      stop();
      if (!image) return failed();
      setStage('reading');
      const decoder = new Worker(new URL('./decode.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.current = decoder;
      decoder.onerror = failed;
      decoder.onmessageerror = failed;
      decoder.onmessage = ({ data }: MessageEvent<string | null>) => {
        if (worker.current !== decoder) return;
        stop();
        if (data) onDate(data);
        else failed();
      };
      decoder.postMessage(image, [image.data.buffer]);
    } catch {
      failed();
    }
  }

  return (
    <div className="grid gap-2">
      <video
        ref={video}
        className="aspect-video w-full rounded-md bg-black object-contain"
        playsInline
        muted
        hidden={stage === 'failed'}
      />
      {stage === 'failed' && <span role="alert">Enter the printed date manually.</span>}
      <div className="flex flex-wrap gap-2">
        {stage !== 'failed' && (
          <Button onClick={read} disabled={stage !== 'ready'} loading={stage === 'reading'}>
            Read date
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>
          Close camera
        </Button>
      </div>
    </div>
  );
}
