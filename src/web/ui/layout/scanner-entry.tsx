import { ArrowLeft, ScanLine } from 'lucide-react';
import { NATIVE_ADMIN_COPY, SCANNER_PATH } from '@/shared/copy/native-admin.ts';
import { isNativeApp } from '../../lib/native-app.ts';

/** The sidebar's Scanner item, shown only in the native staff app. */
export function ScannerNavItem() {
  if (!isNativeApp()) return null;
  return (
    <a
      href={SCANNER_PATH}
      className="flex min-h-9 items-center gap-2.5 rounded-md px-3 text-sm text-fg-muted transition-[color,background-color] duration-(--wl-dur-hover) hover:bg-state-hover-tint hover:text-fg-strong pointer-coarse:min-h-11"
    >
      <ScanLine aria-hidden className="size-4" />
      {NATIVE_ADMIN_COPY.scanner}
    </a>
  );
}

/** The bar's way back to the scanner, shown only in the native staff app. */
export function BackToScanner() {
  if (!isNativeApp()) return null;
  return (
    <a
      href={SCANNER_PATH}
      aria-label={NATIVE_ADMIN_COPY.back}
      title={NATIVE_ADMIN_COPY.back}
      data-bar-extra
      className="flex min-h-9 items-center justify-center gap-1.5 rounded-md px-2 text-sm text-fg-muted transition-[color,background-color] duration-(--wl-dur-hover) hover:bg-state-hover-tint hover:text-fg-strong max-sm:min-w-9 lg:-ml-2 pointer-coarse:min-h-11 pointer-coarse:max-sm:min-w-11"
    >
      <ScanLine aria-hidden className="size-4 sm:hidden" />
      <ArrowLeft aria-hidden className="size-4 max-sm:hidden" />
      <span className="whitespace-nowrap max-sm:sr-only">{NATIVE_ADMIN_COPY.back}</span>
    </a>
  );
}
