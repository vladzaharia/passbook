import { render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insetOf, nativeImeOf, useKeyboardInset } from './keyboard-inset.ts';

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
  document.documentElement.style.removeProperty('--native-ime');
});

describe('the shell keyboard height', () => {
  it('reads --native-ime from the root, and nothing when it is absent or zero', () => {
    const root = document.createElement('div');
    expect(nativeImeOf(root)).toBe(0);
    root.style.setProperty('--native-ime', '0px');
    expect(nativeImeOf(root)).toBe(0);
    root.style.setProperty('--native-ime', '336px');
    expect(nativeImeOf(root)).toBe(336);
  });

  it('feeds --kb when the shell publishes it, and clears when the shell does', async () => {
    stubFrames();
    const seen: number[] = [];
    const { el } = setup((px) => seen.push(px));
    document.documentElement.style.setProperty('--native-ime', '336px');
    await vi.waitFor(() => expect(frames.length).toBe(1));
    flush();
    expect(el().style.getPropertyValue('--kb')).toBe('336px');
    document.documentElement.style.removeProperty('--native-ime');
    await vi.waitFor(() => expect(frames.length).toBe(1));
    flush();
    expect(el().style.getPropertyValue('--kb')).toBe('0px');
    expect(seen).toEqual([0, 336, 0]);
  });

  it('takes the larger of the shell and the browser, never the sum', () => {
    const vk = Object.assign(new EventTarget(), { boundingRect: { height: 300 } });
    Object.defineProperty(navigator, 'virtualKeyboard', { value: vk, configurable: true });
    document.documentElement.style.setProperty('--native-ime', '336px');
    const { el } = setup();
    expect(el().style.getPropertyValue('--kb')).toBe('336px');
    vk.boundingRect.height = 400;
    vk.dispatchEvent(new Event('geometrychange'));
    expect(el().style.getPropertyValue('--kb')).toBe('400px');
  });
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

  describe('data-kb="short"', () => {
    const keyboardUp = (clientHeight: number, inset: number) => {
      const vv = Object.assign(new EventTarget(), { height: 820, offsetTop: 0, scale: 1 });
      Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
      vi.stubGlobal('innerHeight', 820);
      stubFrames();
      const { el } = setup();
      Object.defineProperty(el(), 'clientHeight', { value: clientHeight, configurable: true });
      vv.height = 820 - inset;
      vv.dispatchEvent(new Event('resize'));
      flush();
      return el;
    };

    it('is set when less than 300 px is left above the keyboard', () => {
      expect(keyboardUp(500, 250)().getAttribute('data-kb')).toBe('short');
    });

    it('is absent with room, and with no keyboard', () => {
      expect(keyboardUp(700, 250)().hasAttribute('data-kb')).toBe(false);
      expect(keyboardUp(200, 0)().hasAttribute('data-kb')).toBe(false);
    });

    it('is re-read when the region resizes under the same keyboard', () => {
      const watchers: Array<() => void> = [];
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            watchers.push(cb);
          }
          observe() {}
          disconnect() {}
        },
      );
      const vv = Object.assign(new EventTarget(), { height: 570, offsetTop: 0, scale: 1 });
      Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
      vi.stubGlobal('innerHeight', 820);
      stubFrames();
      const { el } = setup();
      vv.dispatchEvent(new Event('resize'));
      flush();
      Object.defineProperty(el(), 'clientHeight', { value: 700, configurable: true });
      for (const w of watchers) w();
      expect(el().hasAttribute('data-kb')).toBe(false);
      Object.defineProperty(el(), 'clientHeight', { value: 500, configurable: true });
      for (const w of watchers) w();
      expect(el().getAttribute('data-kb')).toBe('short');
    });
  });
});
