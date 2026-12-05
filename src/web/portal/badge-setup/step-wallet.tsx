import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { canAddToWallet, isAndroid } from '../../../shared/device.ts';
import { NATIVE_WALLET_BADGES } from '../../../shared/wallet-choice.ts';
import { AppleWalletBadge, QueryFailed, SkeletonRows } from '../../ui/index.ts';
import { myPassQuery } from '../api.ts';
import { browserDevice } from '../device.ts';
import { PhoneQr } from './phone-qr.tsx';

/** The badge pass into Wallet, by this device: Apple's badge, a native wallet's, or a QR to the phone. */
export function WalletStep({ passId, badgeId }: { passId: string; badgeId: string }) {
  const query = useQuery(myPassQuery(passId));
  const { device } = browserDevice();
  const pass = query.data;
  if (query.isPending) return <SkeletonRows rows={1} />;
  if (query.isError || !pass) {
    return <QueryFailed error={query.error} subject="badge" onRetry={() => query.refetch()} />;
  }
  if (pass.inWallet) {
    return (
      <p className="flex items-center gap-2 text-sm font-medium text-fg-strong">
        <Check aria-hidden className="size-4 text-success" />
        {BADGE_SETUP_COPY.inWallet}
      </p>
    );
  }
  if (!canAddToWallet(device) && !isAndroid(device)) return <PhoneQr badgeId={badgeId} />;
  if (canAddToWallet(device)) {
    return pass.downloadUrl ? (
      <AppleWalletBadge href={pass.downloadUrl} />
    ) : (
      <p className="text-sm text-fg-muted">{BADGE_SETUP_COPY.linkSpent}</p>
    );
  }
  const offers = pass.walletOffers.filter(
    (o) => pass.walletIssuance[o.provider]?.state !== 'disabled',
  );
  if (offers.length === 0)
    return <p className="text-sm text-fg-muted">{BADGE_SETUP_COPY.linkSpent}</p>;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {offers.map((o) => {
        const badge = NATIVE_WALLET_BADGES[o.provider];
        return (
          <a key={o.provider} className="wl-native-badge" href={o.href}>
            <img src={badge.path} alt={badge.label} />
          </a>
        );
      })}
    </div>
  );
}
