import { useResolvedTheme } from '../lib/theme.tsx';
import { LiveCodePill } from './live-code-mark.tsx';

/** The LiveCode pill in the Foil Run stops of the theme on screen. */
export function ThemedLiveCodePill({
  size = 20,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <LiveCodePill size={size} scheme={useResolvedTheme()} {...(className ? { className } : {})} />
  );
}
