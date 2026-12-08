import { personKey } from '../../lib/person.ts';

const pointerKey = () => personKey('wl-tours-pointer');

export function markPointerSeen() {
  try {
    localStorage.setItem(pointerKey(), '1');
  } catch {
    // Storage blocked: the pointer may show once more.
  }
}

export function pointerSeen(): boolean {
  try {
    return localStorage.getItem(pointerKey()) === '1';
  } catch {
    return true;
  }
}
