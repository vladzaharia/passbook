import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { Badge } from '../../ui/index.ts';
import { browserDevice } from '../device.ts';
import { type AppChannel, appsFor, phonePlatform } from './derive-apps.ts';
import { PhoneQr } from './phone-qr.tsx';

function AppRow({ app }: { app: AppChannel }) {
  return (
    <li className="flex min-h-11 items-center gap-2 border-b border-border py-2 last:border-b-0">
      <span className="min-w-0 flex-1 text-sm text-fg-strong">{app.label}</span>
      {app.availability === 'sideload' ? <Badge tone="neutral">{COPY.sideload}</Badge> : null}
      <a
        className="cursor-pointer text-sm font-medium text-accent underline-offset-2 hover:underline"
        href={app.url}
        target="_blank"
        rel="noreferrer"
      >
        {BADGE_SETUP_COPY.get}
      </a>
    </li>
  );
}

function AppList({ apps }: { apps: AppChannel[] }) {
  return (
    <ul className="flex max-w-md flex-col">
      {apps.map((a) => (
        <AppRow key={`${a.platform}-${a.kind}`} app={a} />
      ))}
    </ul>
  );
}

/** The scanner app by platform: this phone's channels, the other phone behind a fold, a QR on a desktop. */
export function AppStep({ badgeId }: { badgeId: string }) {
  const { device } = browserDevice();
  const { mine, other } = appsFor(device);
  const phone = phonePlatform(device) !== null;
  return (
    <div className="flex flex-col gap-4">
      {phone ? (
        mine.length > 0 ? (
          <AppList apps={mine} />
        ) : (
          <p className="text-sm text-fg-muted">{COPY.noApps}</p>
        )
      ) : (
        <>
          <PhoneQr badgeId={badgeId} />
          <a
            className="w-fit cursor-pointer text-sm font-medium text-accent underline-offset-2 hover:underline"
            href="/scan"
          >
            {BADGE_SETUP_COPY.webScanner}
          </a>
        </>
      )}
      {other.length > 0 ? (
        <details className="max-w-md">
          <summary className="min-h-11 cursor-pointer py-2 text-sm text-fg-muted">
            {BADGE_SETUP_COPY.otherPhone}
          </summary>
          <AppList apps={other} />
        </details>
      ) : null}
      <p className="text-xs text-fg-muted">{BADGE_SETUP_COPY.appPairs}</p>
    </div>
  );
}
