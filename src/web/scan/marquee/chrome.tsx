import type { ReactNode } from 'react';
import { ScanOrgLogo } from '../platform/scan-branding.tsx';
import type { LayerContent } from './content.ts';

export function Brand({ c }: { c: LayerContent }) {
  return (
    <header className="cstage-brand">
      <span className="cstage-brand-mark">
        <ScanOrgLogo
          className="cstage-brand-logo"
          src={c.logoUrl}
          name=""
          fallback={<span aria-hidden>{c.brandName.charAt(0) || 'P'}</span>}
        />
      </span>
      <p>{c.brandName}</p>
    </header>
  );
}

/** The announced copy: the live layer carries the polite live region, a leaving one has none. */
export function Copy({
  live,
  className,
  children,
}: {
  live: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      {...(live ? { 'aria-live': 'polite' as const } : {})}
      className={`${live ? 'cstage-copy' : 'mq-leaving'}${className ? ` ${className}` : ''}`}
    >
      {children}
    </section>
  );
}
