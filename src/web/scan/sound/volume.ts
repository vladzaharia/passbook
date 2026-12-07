const KEY = 'passbook-scan-volume';
const DEFAULT = 0.8;
let level: number | undefined;

/** The master level, 0 to 1: the device's own, kept in its storage. */
export function volume(): number {
  if (level === undefined)
    try {
      const saved = localStorage.getItem(KEY);
      level = saved !== null && Number(saved) >= 0 && Number(saved) <= 1 ? Number(saved) : DEFAULT;
    } catch {
      level = DEFAULT;
    }
  return level;
}

export function setVolume(next: number) {
  level = Math.min(1, Math.max(0, next));
  try {
    localStorage.setItem(KEY, String(level));
  } catch {
    // Unsaved: the choice holds for this visit.
  }
}
