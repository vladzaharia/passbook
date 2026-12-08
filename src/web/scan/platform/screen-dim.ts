/** Opacity of the black layer for a backlight level: the floor 0.05 gives 0.95. */
export const dimOpacity = (level: number) => 1 - level;

/**
 * The browser fallback for G15 brightness: one fixed, full-viewport, click-through black layer.
 * It mounts inside `.cstage` at z 15, above the stage content and below the staff sheet (20),
 * so staff never work through a dim. A ramp is an opacity transition only; a verdict has no ramp, and
 * reduced motion never ramps.
 */
export function createScreenDim(
  doc: Document = document,
  reducedMotion: () => boolean = () =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  host: () => HTMLElement = () => doc.body,
) {
  let layer: HTMLElement | null = null;
  const ensure = () => {
    if (layer) return layer;
    layer = doc.createElement('div');
    layer.setAttribute('data-screen-dim', '');
    layer.setAttribute('aria-hidden', 'true');
    const rules = {
      position: 'fixed',
      inset: '0',
      background: '#000',
      'pointer-events': 'none',
      'z-index': '15',
      opacity: '0',
    };
    for (const [name, value] of Object.entries(rules)) layer.style.setProperty(name, value);
    host().append(layer);
    return layer;
  };
  return {
    /** `null` or full level takes the dim off. */
    set(level: number | null, rampMs: number) {
      const opacity = level === null ? 0 : dimOpacity(level);
      if (!layer && opacity === 0) return;
      const el = ensure();
      el.style.transition = rampMs > 0 && !reducedMotion() ? `opacity ${rampMs}ms linear` : 'none';
      el.style.opacity = String(opacity);
    },
    clear() {
      layer?.remove();
      layer = null;
    },
  };
}
