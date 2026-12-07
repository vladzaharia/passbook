import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { Badge } from '@/web/ui/index.ts';
import { HardwareBadges } from './hardware-badges.tsx';

/** What a paired device reports about itself. */
export function DeviceCapabilities({
  capabilities: c,
}: {
  capabilities: ScanningDevice['capabilities'];
}) {
  if (!c) return null;
  return (
    <div className="grid gap-2 text-sm">
      <p className="font-medium text-fg-strong">
        {c.width} × {c.height} viewport
      </p>
      <div className="flex flex-wrap gap-2">
        {c.hardware?.length ? (
          <HardwareBadges hardware={c.hardware} />
        ) : (
          <>
            {c.camera === 'available' ? <Badge>Camera</Badge> : null}
            {c.nativeBarcode ? <Badge>Android barcode reader</Badge> : null}
          </>
        )}
        {c.keyboard ? <Badge>Keyboard input</Badge> : null}
        {c.touch ? <Badge>Touch</Badge> : null}
        {c.draftFailures ? (
          <Badge tone="warning">Amount drafts failed ×{c.draftFailures}</Badge>
        ) : null}
        {c.native ? (
          <>
            <Badge>{c.native.platform === 'ios' ? 'iPhone/iPad' : 'Android'}</Badge>
            {c.native.nfc.formats.includes('ndef') ? <Badge>NDEF tag input</Badge> : null}
            {c.native.camera.permission === 'denied' ? <Badge>Camera access denied</Badge> : null}
            {c.native.vas.available ? <Badge>Wallet pass reader</Badge> : null}
            {c.native.nfc.formats.includes('wallet-vas') && !c.native.vas.available ? (
              <Badge>VAS verification unavailable</Badge>
            ) : null}
            {c.native.platform === 'ios' && !c.native.vas.available ? (
              <Badge>Wallet pass reader unavailable</Badge>
            ) : null}
            {c.native.layout?.posture === 'half-folded' ? (
              <Badge>Half folded</Badge>
            ) : c.native.layout?.posture === 'unfolded' ? (
              <Badge>Unfolded</Badge>
            ) : null}
            {c.native.customerDisplay.active ? <Badge>Marquee active</Badge> : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
