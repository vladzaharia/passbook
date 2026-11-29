// The browser globals the buddy's hooks name (art/replay.ts, lib/motion.ts). They never run in the
// Worker; this only lets the Worker project typecheck the shared StateView.
declare function matchMedia(query: string): { matches: boolean };
declare function requestAnimationFrame(callback: (time: number) => void): number;
declare function cancelAnimationFrame(handle: number): void;
declare const CSS: { supports(condition: string): boolean };
declare class IntersectionObserver {
  constructor(
    callback: (entries: { isIntersecting: boolean; intersectionRatio: number }[]) => void,
    init?: { threshold?: number | number[] },
  );
  observe(target: Element): void;
  disconnect(): void;
}
declare const document: {
  cookie: string;
  head: HTMLElement;
  documentElement: HTMLElement;
  createElement(tag: string): Element;
  querySelectorAll<T extends Element = Element>(selector: string): Iterable<T>;
};
declare const window: {
  matchMedia(query: string): {
    matches: boolean;
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
  };
};
declare const location: { protocol: string };
interface Navigator {
  clipboard: { writeText(value: string): Promise<void> };
}
interface Element {
  getBoundingClientRect(): { top: number; bottom: number; left: number; right: number };
  addEventListener(type: string, listener: (event: Event) => void, options?: unknown): void;
  removeEventListener(type: string, listener: (event: Event) => void, options?: unknown): void;
}
interface HTMLElement {
  style: { setProperty(name: string, value: string): void; removeProperty(name: string): void };
  dataset: Record<string, string | undefined>;
  offsetWidth: number;
  appendChild<T>(node: T): T;
  querySelectorAll<T extends Element = Element>(selector: string): Iterable<T>;
}
