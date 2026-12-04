import { Eraser } from 'lucide-react';
import { type PointerEvent, useEffect, useRef } from 'react';
import { AGREEMENT_SIGNATURE_MAX_BYTES } from '../../../../shared/contracts/scan-agreements.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { KioskButton } from './kiosk-chrome.tsx';
import './walkin-sign.css';

/** A tap or a scratch is not a signature. */
const MIN_STROKE = 40;
const W = 600;
const H = 180;
const INK = '#111827';
const PREFIX = 'data:image/png;base64,';
/** Base64 length that decodes to the contract's byte limit. */
const MAX_CHARS = Math.floor((AGREEMENT_SIGNATURE_MAX_BYTES * 4) / 3);

/** The ink as base64 PNG: a shrunk copy when the drawing is too large for the contract. */
export function exportPng(canvas: HTMLCanvasElement): string | undefined {
  const full = canvas.toDataURL('image/png');
  if (!full.startsWith(PREFIX)) return undefined;
  const whole = full.slice(PREFIX.length);
  if (whole.length <= MAX_CHARS) return whole;
  const small = document.createElement('canvas');
  small.width = W / 2;
  small.height = H / 2;
  small.getContext('2d')?.drawImage(canvas, 0, 0, W / 2, H / 2);
  const b64 = small.toDataURL('image/png').slice(PREFIX.length);
  return b64.length <= MAX_CHARS ? b64 : undefined;
}

/**
 * A signature drawn with a finger or a pen. The ink lives in this canvas and, as a base64 PNG, in the
 * flow's state until the request: no storage, and the idle reset wipes it with the rest.
 */
export function SignaturePad({
  value,
  onChange,
  label,
}: {
  value: string | undefined;
  onChange: (png: string | undefined) => void;
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const length = useRef(0);

  const paper = (ctx: CanvasRenderingContext2D) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = INK;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  };

  // Mount: a white sheet, and the earlier drawing when the guest comes back to this step.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `value` only seeds the canvas on mount
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    paper(ctx);
    length.current = value ? MIN_STROKE : 0;
    if (!value) return;
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0, W, H);
    img.src = PREFIX + value;
  }, []);

  const at = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / (r.width || 1)) * W,
      y: ((e.clientY - r.top) / (r.height || 1)) * H,
    };
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = at(e);
    last.current = p;
    const ctx = e.currentTarget.getContext('2d');
    ctx?.beginPath();
    ctx?.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
    ctx?.fill();
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const from = last.current;
    const ctx = e.currentTarget.getContext('2d');
    if (!from || !ctx) return;
    const p = at(e);
    length.current += Math.hypot(p.x - from.x, p.y - from.y);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  };
  const up = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!last.current) return;
    last.current = null;
    // Total ink since mount or Clear: a dot or a t-cross after a real stroke keeps the signature.
    if (length.current < MIN_STROKE) return;
    onChange(exportPng(e.currentTarget));
  };
  const clear = () => {
    const ctx = ref.current?.getContext('2d');
    if (ctx) paper(ctx);
    length.current = 0;
    onChange(undefined);
  };

  return (
    <div className="ksign" data-signed={value ? '' : undefined}>
      <div className="ksign-paper">
        <canvas
          ref={ref}
          className="ksign-pad"
          width={W}
          height={H}
          role="img"
          aria-label={label}
          data-testid="kiosk-signature"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
        <span aria-hidden className="ksign-line">
          {KIOSK_COPY.walkIn.signHere}
        </span>
      </div>
      <KioskButton
        tone="quiet"
        icon={<Eraser aria-hidden />}
        disabled={!value}
        onClick={clear}
        testId="kiosk-signature-clear"
      >
        {KIOSK_COPY.walkIn.clear}
      </KioskButton>
    </div>
  );
}
