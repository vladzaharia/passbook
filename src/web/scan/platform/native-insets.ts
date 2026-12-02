export type NativeInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
  ime: number;
};

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** The shell's safe areas and keyboard height, in CSS px, for the page's own padding. */
export function applyNativeInsets(
  insets: NativeInsets,
  root: HTMLElement = document.documentElement,
) {
  const set = (name: string, value: number) => root.style.setProperty(name, `${value}px`);
  for (const side of SIDES) set(`--native-inset-${side}`, insets[side]);
  set('--native-ime', insets.ime);
}

export function clearNativeInsets(root: HTMLElement = document.documentElement) {
  for (const side of SIDES) root.style.removeProperty(`--native-inset-${side}`);
  root.style.removeProperty('--native-ime');
}
