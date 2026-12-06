import { type ComponentProps, lazy, Suspense } from 'react';
import type { KioskBoot as KioskBootType } from './kiosk-boot.tsx';

const KioskBoot = lazy(() => import('./kiosk-boot.tsx').then((m) => ({ default: m.KioskBoot })));

/** The kiosk core, loaded on demand. */
export const KioskBootLazy = (props: ComponentProps<typeof KioskBootType>) => (
  <Suspense fallback={null}>
    <KioskBoot {...props} />
  </Suspense>
);
