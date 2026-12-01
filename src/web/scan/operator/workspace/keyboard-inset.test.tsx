import { render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insetOf, useKeyboardInset } from './keyboard-inset.ts';

function Host({
  onInset,
  target,
}: {
  onInset?: (px: number) => void;
  target: React.RefObject<HTMLDivElement | null>;
}) {
  useKeyboardInset(target, onInset);
  return <div ref={target} />;
}

const setup = (onInset?: (px: number) => void) => {
  const target = createRef<HTMLDivElement>();
  const view = render(<Host target={target} onInset={onInset} />);
  return { el: () => target.current as HTMLDivElement, ...view };
};

const frames: FrameRequestCallback[] = [];
const flush = () => {
  for (const f of frames.splice(0)) f(0);
};

function stubFrames() {
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'virtualKeyboard');
  Reflect.deleteProperty(window, 'visualViewport');
  frames.length = 0;
});

describe('insetOf', () => {
  it('counts what the visual viewport lost below and above, never less than 0', () => {
    expect(insetOf(820, { height: 420, offsetTop: 0 })).toBe(400);
    expect(insetOf(820, { height: 420, offsetTop: 30 })).toBe(370);
    expect(insetOf(820, { height: 820, offsetTop: 0 })).toBe(0);
    expect(insetOf(820, { height: 830, offsetTop: 0 })).toBe(0);
  });
});

describe('useKeyboardInset', () => {
  it('reads navigator.virtualKeyboard geometry where it exists', () => {
    const vk = Object.assign(new EventTarget(), { boundingRect: { height: 0 } });
    Object.defineProperty(navigator, 'virtualKeyboard', { value: vk, configurable: true });
    const seen: number[] = [];
    const { el } = setup((px) => seen.push(px));
    vk.boundingRect.height = 396.4;
    vk.dispatchEvent(new Event('geometrychange'));
    expect(el().style.getPropertyValue('--kb')).toBe('396px');
    expect(seen).toEqual([396]);
  });

  it('else follows visualViewport resize and scroll, once per frame', () => {
    stubFrames();
    const vv = Object.assign(new EventTarget(), { height: 820, offsetTop: 0 });
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    vi.stubGlobal('innerHeight', 820);
    const { el } = setup();
    vv.height = 420;
    vv.dispatchEvent(new Event('resize'));
    vv.offsetTop = 20;
    vv.dispatchEvent(new Event('scroll'));
    expect(frames).toHaveLength(1);
    flush();
    expect(el().style.getPropertyValue('--kb')).toBe('380px');
    vv.height = 820;
    vv.offsetTop = 0;
    vv.dispatchEvent(new Event('resize'));
    flush();
    expect(el().style.getPropertyValue('--kb')).toBe('0px');
  });

  it('with both, the larger inset wins', () => {
    stubFrames();
    const vk = Object.assign(new EventTarget(), { boundingRect: { height: 0 } });
    Object.defineProperty(navigator, 'virtualKeyboard', { value: vk, configurable: true });
    const vv = Object.assign(new EventTarget(), { height: 820, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    vi.stubGlobal('innerHeight', 820);
    const { el } = setup();
    vv.height = 420;
    vv.dispatchEvent(new Event('resize'));
    flush();
    expect(el().style.getPropertyValue('--kb')).toBe('400px');
    vk.boundingRect.height = 450;
    vk.dispatchEvent(new Event('geometrychange'));
    expect(el().style.getPropertyValue('--kb')).toBe('450px');
    vk.boundingRect.height = 100;
    vk.dispatchEvent(new Event('geometrychange'));
    expect(el().style.getPropertyValue('--kb')).toBe('400px');
  });

  it('pinch-zoom is not a keyboard', () => {
    stubFrames();
    const vv = Object.assign(new EventTarget(), { height: 820, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    vi.stubGlobal('innerHeight', 820);
    const seen: number[] = [];
    const { el } = setup((px) => seen.push(px));
    vv.height = 547;
    vv.scale = 1.5;
    vv.dispatchEvent(new Event('resize'));
    flush();
    expect(el().style.getPropertyValue('--kb')).toBe('0px');
    expect(seen.at(-1)).toBe(0);
  });

  it('with neither API the inset is 0', () => {
    Object.defineProperty(window, 'visualViewport', { value: null, configurable: true });
    const { el } = setup();
    expect(el().style.getPropertyValue('--kb')).toBe('0px');
  });
});
