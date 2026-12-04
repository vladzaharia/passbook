import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignaturePad } from './signature-pad.tsx';

let ctx = {
  fillRect: vi.fn(),
  beginPath: vi.fn(),
  arc: vi.fn(),
  fill: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
  drawImage: vi.fn(),
};

const fresh = () => ({
  fillRect: vi.fn(),
  beginPath: vi.fn(),
  arc: vi.fn(),
  fill: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
  drawImage: vi.fn(),
});

beforeEach(() => {
  ctx = fresh();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
    'data:image/png;base64,SIGNED',
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const stroke = (pad: HTMLElement) => {
  fireEvent.pointerDown(pad, { clientX: 10, clientY: 10, pointerId: 1 });
  fireEvent.pointerMove(pad, { clientX: 40, clientY: 30, pointerId: 1 });
  fireEvent.pointerUp(pad, { clientX: 40, clientY: 30, pointerId: 1 });
};

describe('SignaturePad', () => {
  it('draws a stroke and reports the PNG without its prefix', () => {
    const onChange = vi.fn();
    render(<SignaturePad value={undefined} onChange={onChange} label="Sign here" />);
    stroke(screen.getByTestId('kiosk-signature'));
    expect(ctx.stroke).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith('SIGNED');
  });

  it('a tap is not a signature', () => {
    const onChange = vi.fn();
    render(<SignaturePad value={undefined} onChange={onChange} label="Sign here" />);
    const pad = screen.getByTestId('kiosk-signature');
    fireEvent.pointerDown(pad, { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(pad, { clientX: 10, clientY: 10, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a long stroke then a dot keeps the ink and exports', () => {
    const onChange = vi.fn();
    render(<SignaturePad value={undefined} onChange={onChange} label="Sign here" />);
    const pad = screen.getByTestId('kiosk-signature');
    stroke(pad);
    onChange.mockClear();
    fireEvent.pointerDown(pad, { clientX: 50, clientY: 5, pointerId: 1 });
    fireEvent.pointerUp(pad, { clientX: 50, clientY: 5, pointerId: 1 });
    expect(onChange).toHaveBeenCalledWith('SIGNED');
    expect(onChange).not.toHaveBeenCalledWith(undefined);
  });

  it('ignores a move with no pointer down', () => {
    const onChange = vi.fn();
    render(<SignaturePad value={undefined} onChange={onChange} label="Sign here" />);
    fireEvent.pointerMove(screen.getByTestId('kiosk-signature'), { clientX: 5, clientY: 5 });
    fireEvent.pointerUp(screen.getByTestId('kiosk-signature'));
    expect(ctx.stroke).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Clear is off until signed, then wipes the pad and the value', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <SignaturePad value={undefined} onChange={onChange} label="Sign here" />,
    );
    expect(screen.getByTestId('kiosk-signature-clear')).toBeDisabled();
    rerender(<SignaturePad value="SIGNED" onChange={onChange} label="Sign here" />);
    ctx.fillRect.mockClear();
    fireEvent.click(screen.getByTestId('kiosk-signature-clear'));
    expect(ctx.fillRect).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it('writes nothing to storage', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    render(<SignaturePad value={undefined} onChange={() => undefined} label="Sign here" />);
    stroke(screen.getByTestId('kiosk-signature'));
    expect(set).not.toHaveBeenCalled();
  });
});
