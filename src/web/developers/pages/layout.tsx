import { Menu } from 'lucide-react';
import { type ReactNode, useContext } from 'react';
import { DEV_COPY } from '../../../shared/copy/developers.ts';
import { SEARCH_COPY } from '../../../shared/copy/developers-search.ts';
import { LEGAL_LINKS } from '../../../shared/copy/legal-links.ts';
import { PATHS } from '../../../shared/developers.ts';
import { wbHref } from '../../../shared/workbench.ts';
import { BuddyFace } from '../../ui/art/face.tsx';
import { IconButton } from '../../ui/icon-button.tsx';
import { Menubar, MenubarNav, MenubarSearch, SignInButton } from '../../ui/layout/menubar.tsx';
import { Wordmark } from '../../ui/layout/wordmark.tsx';
import type { Site } from '../model/types.ts';
import { Frame, SideNav } from './nav-tree.tsx';
import { Crumbs, Pager, Toc } from './toc.tsx';

export const SIGN_IN = '/login?next=%2Fdevelopers';
export type NavKey = (typeof DEV_COPY.nav)[number]['key'];

/** Quickstart and the Playground are Workbench areas; the rest are docs. */
export const NAV_PATH: Record<NavKey, string> = {
  quickstart: wbHref('quickstart'),
  guides: PATHS.guides,
  reference: PATHS.reference,
  playground: wbHref('design'),
};

/**
 * The companion link: signed out it opens Quickstart; shell/workbench-link.ts points it at the last
 * context's Home for a signed-in reader, and says "Back to Workbench" when `from=workbench`.
 */
function CompanionLink() {
  return (
    <a className="btn outline sm dev-wb" href={wbHref('quickstart')} data-wb-link>
      <BuddyFace size="sm" mood="neutral" className="dev-wb-face" />
      <span data-wb-label>{DEV_COPY.companion.label}</span>
    </a>
  );
}

/**
 * The bar. Its `controls` slot holds, left of the account menu, the activity tray (OP-3 mounts the
 * shared OperationTray first in it) and the sandbox chip.
 */
export function TopBar({
  active,
  surface = DEV_COPY.brand,
}: {
  active?: NavKey;
  surface?: string;
}) {
  return (
    <Menubar
      width="full"
      start={
        <IconButton
          label={DEV_COPY.menu}
          icon={<Menu aria-hidden="true" />}
          className="dev-menu-btn"
          data-menu-button
          aria-expanded="false"
          aria-controls="dev-menu"
        />
      }
      brand={
        // The box decides compact by its own width (wordmark.css); a fixed 12.5rem once the nav sits beside it.
        <div className="wl-lk-box min-w-0 flex-1 min-[1180px]:w-[12.5rem] min-[1180px]:flex-none">
          <Wordmark to={PATHS.home} reload hello={false} surface={surface} />
        </div>
      }
      nav={
        // The wrapper keeps the nav out of the flex row (display: contents); it shows from 1180 px (dev-layout.css).
        <div className="dev-nav">
          <MenubarNav
            label="Sections"
            items={DEV_COPY.nav.map((n) => ({
              label: n.label,
              href: NAV_PATH[n.key],
              current: n.key === active,
            }))}
          />
        </div>
      }
      search={
        <MenubarSearch
          label={SEARCH_COPY.label}
          hint="⌘K"
          collapsible
          data-search
          aria-keyshortcuts="Meta+K Control+K"
        />
      }
      // The activity tray (OperationTray, `operations` island) on every page, then the sandbox chip
      // (island) when there is one.
      controls={
        <>
          <CompanionLink />
          <span data-island="operations" />
          <span data-island="org-chip" />
        </>
      }
      account={
        <span data-island="account">
          <SignInButton>
            <a href={SIGN_IN}>{DEV_COPY.signIn}</a>
          </SignInButton>
        </span>
      }
    />
  );
}

/** "page" only on the page the chip links to; its section otherwise ("true"). */
function chipCurrent(key: NavKey, active: NavKey | undefined, path: string) {
  if (key !== active) return undefined;
  return NAV_PATH[key] === path ? 'page' : 'true';
}

/**
 * The sheet's top, below 1181 px, where the bar's sections are not on screen: the five sections,
 * then Sandbox and Spaces (empty in the prerender, filled for a signed-in reader by
 * shell/menu-sheet.ts); signed out, the sheet ends the block with Sign in.
 */
function SheetTop({ active, path }: { active?: NavKey; path: string }) {
  return (
    <div className="menu-only stack">
      <div className="menu-sections">
        <a className="menu-wb" href={wbHref('quickstart')} data-wb-link>
          <span data-wb-label>{DEV_COPY.companion.label}</span>
        </a>
        {DEV_COPY.nav.map((n) => (
          <a key={n.key} href={NAV_PATH[n.key]} aria-current={chipCurrent(n.key, active, path)}>
            {n.label}
          </a>
        ))}
      </div>
      <div className="menu-sandbox stack" data-menu-sandbox hidden />
      <div className="menu-spaces stack" data-menu-spaces hidden />
      <a className="menu-signin" href={SIGN_IN} data-menu-signin>
        {DEV_COPY.sheet.signIn}
      </a>
    </div>
  );
}

export function Footer({ site }: { site: Site }) {
  const latest = site.changelog[0];
  const version = site.versions[0];
  return (
    <footer className="foot">
      <span className="foot-links">
        <a href={PATHS.changelog}>
          {DEV_COPY.footer.changelog}
          {latest ? <span className="pill accent">{DEV_COPY.footer.whatsNew}</span> : null}
        </a>
        {version ? (
          <a href={`${PATHS.changelog}#version-${version.date}`}>
            <span className="pill neutral mono">{version.date}</span>
          </a>
        ) : null}
        <a href={PATHS.status}>{DEV_COPY.footer.status}</a>
        <a href={PATHS.openapi}>{DEV_COPY.footer.openapi}</a>
        <a href={PATHS.llms}>{DEV_COPY.footer.llms}</a>
        {LEGAL_LINKS.map((l) => (
          <a key={l.key} href={l.url} rel="noopener">
            {l.label}
          </a>
        ))}
      </span>
    </footer>
  );
}

/**
 * One frame for every page. Docs pages: the tree, the content, "On this page". `app` pages keep the
 * full width with no tree from 1181 px; `bare` pages (home) are the bar, their own content and the
 * footer. Below 1181 px the tree is the sheet.
 */
export function Shell({
  site,
  active,
  children,
  app,
  bare,
}: {
  site: Site;
  active?: NavKey;
  children: ReactNode;
  /** A tool with its own full-width column. */
  app?: boolean;
  /** Home: no docs grid. */
  bare?: boolean;
}) {
  const f = useContext(Frame);
  const hasToc = (f.toc?.length ?? 0) >= 2;
  const cls = ['docs', app ? 'no-side app' : '', hasToc ? 'has-toc' : ''].filter(Boolean).join(' ');
  const around = f.crumbs ? <Crumbs items={f.crumbs} /> : null;
  return (
    <>
      <a className="skip" href="#main">
        {DEV_COPY.skip}
      </a>
      <TopBar active={active} surface={f.surface} />
      {bare ? (
        <>
          <SideNav site={site} drawer top={<SheetTop active={active} path={f.path} />} />
          <main id="main">
            {around}
            {children}
          </main>
        </>
      ) : (
        <div className={cls}>
          <SideNav site={site} drawer={app} top={<SheetTop active={active} path={f.path} />} />
          <main id="main" className="main">
            {around}
            {children}
            {f.pager ? <Pager {...f.pager} /> : null}
          </main>
          {hasToc && f.toc ? <Toc items={f.toc} /> : null}
        </div>
      )}
      <Footer site={site} />
    </>
  );
}
