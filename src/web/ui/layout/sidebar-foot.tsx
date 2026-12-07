import { Link } from '@tanstack/react-router';
import { ArrowUpRight, Compass, Wrench } from 'lucide-react';
import { REHEARSAL_PAGE } from '@/shared/copy/rehearsal-surfaces.ts';
import { BRIDGE_COPY } from '@/shared/copy/workbench-bridge.ts';
import { isNativeApp } from '../../lib/native-app.ts';
import { canAccessOrgSection } from '../../lib/guards.ts';
import { useAdminScope, useOrgScope } from '../../lib/org-filter.tsx';
import type { AdminScope } from '../../lib/scope.ts';
import { useWorkbenchBridge } from '../../lib/workbench-bridge.ts';
import { REHEARSAL_ON } from '../lesson/catalog.ts';
import { ScannerNavItem } from './scanner-entry.tsx';

const ITEM =
  'flex min-h-9 items-center gap-2.5 rounded-md px-3 text-sm text-fg-muted transition-[color,background-color] duration-(--wl-dur-hover) hover:bg-state-hover-tint hover:text-fg-strong pointer-coarse:min-h-11';

/** The Rehearsal page, beside Workbench: org and platform pages, not the native app. */
function RehearsalNavItem({ scope }: { scope: AdminScope }) {
  const body = (
    <>
      <Compass aria-hidden className="size-4" />
      {REHEARSAL_PAGE.entry}
    </>
  );
  return scope.kind === 'org' ? (
    <Link to="/admin/o/$orgId/rehearsal" params={{ orgId: scope.orgId }} className={ITEM}>
      {body}
    </Link>
  ) : (
    <Link to="/admin/platform/rehearsal" className={ITEM}>
      {body}
    </Link>
  );
}

/** The sidebar's foot: the org's Workbench, which opens in Test whatever mode admin is in. */
export function SidebarFoot() {
  const bridge = useWorkbenchBridge();
  const native = isNativeApp();
  const at = useAdminScope();
  const { membership } = useOrgScope();
  const mayRead = canAccessOrgSection('/rehearsal', membership);
  const here =
    REHEARSAL_ON && !native && (at?.kind === 'platform' || (at?.kind === 'org' && mayRead))
      ? at
      : null;
  if (!bridge && !native && !here) return null;
  return (
    <div className="shrink-0 border-t border-border p-2">
      <ScannerNavItem />
      {here ? <RehearsalNavItem scope={here} /> : null}
      {bridge ? (
        <a
          href={bridge.href('home')}
          title={BRIDGE_COPY.opensTest}
          className="flex min-h-9 items-center gap-2.5 rounded-md px-3 text-sm text-fg-muted transition-[color,background-color] duration-(--wl-dur-hover) hover:bg-state-hover-tint hover:text-fg-strong pointer-coarse:min-h-11"
        >
          <Wrench aria-hidden className="size-4" />
          {BRIDGE_COPY.entry}
          <span className="ml-auto flex items-center gap-1.5 text-xs">
            {BRIDGE_COPY.test}
            <ArrowUpRight aria-hidden className="size-4" />
          </span>
        </a>
      ) : null}
    </div>
  );
}
