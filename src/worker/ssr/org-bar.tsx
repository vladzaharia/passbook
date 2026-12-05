import { renderToStaticMarkup } from 'react-dom/server';
import type { OrgBrand } from '../../shared/contracts/brand.ts';
import { passbookCredit } from '../../shared/copy/passbook-credit.ts';
import { BrandMark } from '../../web/ui/layout/brand-mark.tsx';
import { LegalLinks } from '../../web/ui/legal-links.tsx';

/** The logo drawn at most this big: a bar's height, and a width that leaves the page room. */
const LOGO_MAX = { h: 32, w: 176 };

/** The web logo at its display size, or the org's name when it has no logo. */
export function OrgLogo({ brand, max = LOGO_MAX }: { brand: OrgBrand; max?: typeof LOGO_MAX }) {
  const logo = brand.logo;
  if (!logo) return <span className="org-name">{brand.name}</span>;
  const scale = Math.min(1, max.h / logo.h, max.w / logo.w);
  return (
    <img
      className="org-logo"
      src={logo.path}
      alt={brand.name}
      width={Math.max(1, Math.round(logo.w * scale))}
      height={Math.max(1, Math.round(logo.h * scale))}
      decoding="async"
    />
  );
}

/**
 * The org's bar on hosted pages (AppShell's: 56 px with its border, sticky, page surface). It
 * carries the web logo, else the org's name; a pass's icon is a notification square drawn per
 * pass, never the org's mark.
 */
export function OrgBar({ orgName, brand }: { orgName: string; brand?: OrgBrand | undefined }) {
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-surface-page pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-[calc(3.5rem-1px)] w-full max-w-5xl items-center px-safe">
        {brand?.logo ? (
          <OrgLogo brand={brand} />
        ) : (
          <span className="min-w-0 truncate text-base font-semibold text-fg-strong">{orgName}</span>
        )}
      </div>
    </header>
  );
}

/**
 * The foot of an org's page: the PassBook credit (`full` "Powered by", the mark and the name,
 * `small` the mark alone, named PassBook for screen readers, `none` nothing), then the Terms and
 * Privacy links, which never depend on the org's choice.
 */
export function OrgMark({
  brand,
  legal = true,
}: {
  brand?: OrgBrand | undefined;
  /** False on a screen held up at a door, where nobody reads a footer. */
  legal?: boolean;
}) {
  const credit = passbookCredit(brand?.mark);
  if (!credit && !legal) return null;
  return (
    <footer className="org-foot">
      {credit ? (
        <div className="org-credit">
          {credit.text && <span>{credit.text}</span>}
          {credit.mark && (
            <span
              {...(credit.label
                ? { 'aria-hidden': true }
                : { role: 'img', 'aria-label': credit.name })}
            >
              <BrandMark />
            </span>
          )}
          {credit.label && <span>{credit.name}</span>}
        </div>
      ) : null}
      {legal ? <LegalLinks /> : null}
    </footer>
  );
}

export const orgLogoHtml = (brand: OrgBrand) =>
  renderToStaticMarkup(<OrgLogo brand={brand} max={{ h: 40, w: 200 }} />);
export const orgMarkHtml = (brand: OrgBrand | undefined, legal = true) =>
  renderToStaticMarkup(<OrgMark brand={brand} legal={legal} />);
