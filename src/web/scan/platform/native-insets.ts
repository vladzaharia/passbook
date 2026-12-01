export type NativeInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
  ime: number;
};

/** The shell's safe areas and keyboard height, in CSS px, for the page's own padding. */
export function applyNativeInsets(
  insets: NativeInsets,
  root: HTMLElement = document.documentElement,
) {
  const set = (name: string, value: number) => root.style.setProperty(name, `${value}px`);
  set('--native-inset-top', insets.top);
  set('--native-inset-right', insets.right);
  set('--native-inset-bottom', insets.bottom);
  set('--native-inset-left', insets.left);
  set('--native-ime', insets.ime);
}
