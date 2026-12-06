import { LIVE_CODE_MARKETING as W } from './livecode-copy.ts';

/** Fills the LiveCode section's words from the one copy constant, then loads the mark when it is near. */
export function mountLiveCode(): void {
  const root = document.getElementById('livecode');
  if (!root) return;
  for (const [k, v] of Object.entries({ name: W.name, line: W.line, more: W.more })) {
    const el = root.querySelector(`[data-lc="${k}"]`);
    if (el) el.textContent = k === 'name' ? `${v}.` : v;
  }
  void import('./livecode-from.ts').then((m) => {
    const el = root.querySelector('[data-lc="from"]');
    if (el) el.textContent = m.liveCodeFrom();
  });
  const stage = root.querySelector<HTMLElement>('[data-lc-stage]');
  if (!stage) return;
  const load = () => void import('./livecode-mark.ts').then((m) => m.drawLiveCode(stage));
  if (!('IntersectionObserver' in window)) {
    load();
    return;
  }
  const io = new IntersectionObserver(
    (es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      io.disconnect();
      load();
    },
    { rootMargin: '200px' },
  );
  io.observe(stage);
}
