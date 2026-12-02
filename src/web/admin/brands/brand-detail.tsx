import { Link, useNavigate } from '@tanstack/react-router';
import { Archive, ArrowRightLeft, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import type { Brand } from '@/shared/contracts/brands.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DropdownMenuItem,
  detailError,
  KeyValue,
  MoreMenu,
  PageHeader,
  SkeletonDetail,
  StatusPill,
} from '@/web/ui/index.ts';
import { useBrand, useBrands } from './api.ts';
import { type BrandAsk, BrandDialogs } from './brand-dialogs.tsx';
import { IdPill } from './id-pills.tsx';
import { useCanMovePasses } from './move-api.ts';
import { brandKey, MovePassesDialog } from './move-passes-dialog.tsx';

const Swatch = ({ color }: { color: string }) => (
  <span className="inline-flex items-center gap-2">
    <span
      aria-hidden
      className="size-4 rounded-sm border border-border-strong"
      style={{ backgroundColor: color }}
    />
    <span className="font-mono text-xs">{color}</span>
  </span>
);

function LookCard({ brand }: { brand: Brand }) {
  const { accent, passColors } = brand.branding;
  return (
    <Card>
      <CardHeader title="Look" />
      <CardBody>
        <KeyValue
          items={[
            { label: 'Accent', value: accent ? <Swatch color={accent} /> : 'Default' },
            {
              label: 'Background',
              value: passColors ? <Swatch color={passColors.background} /> : 'Template',
            },
            {
              label: 'Text',
              value: passColors ? <Swatch color={passColors.foreground} /> : 'Template',
            },
            {
              label: 'Labels',
              value: passColors ? <Swatch color={passColors.label} /> : 'Template',
            },
          ]}
        />
      </CardBody>
    </Card>
  );
}

function UsedByCard({ orgId, brand }: { orgId: string; brand: Brand }) {
  return (
    <Card>
      <CardHeader title="Used by" />
      <CardBody>
        <p className="text-sm text-fg">
          {brand.templates === 0 ? (
            'No templates'
          ) : (
            <Link
              to="/admin/o/$orgId/templates"
              params={{ orgId }}
              className="font-medium hover:underline"
            >
              {brand.templates} {brand.templates === 1 ? 'template' : 'templates'}
            </Link>
          )}
        </p>
      </CardBody>
    </Card>
  );
}

function IdsCard({ brand }: { brand: Brand }) {
  return (
    <Card>
      <CardHeader title="Wallet IDs" />
      <CardBody>
        <KeyValue
          items={[
            {
              label: 'Apple',
              value: (
                <span className="flex flex-wrap items-center gap-2">
                  <IdPill id={brand.apple} brandStatus={brand.status} />
                  {brand.apple ? (
                    <code className="font-mono text-xs text-fg-muted">
                      {brand.apple.passTypeIdentifier}
                    </code>
                  ) : null}
                </span>
              ),
            },
            { label: 'Google', value: <IdPill id={brand.google} brandStatus={brand.status} /> },
          ]}
        />
      </CardBody>
    </Card>
  );
}

/** One brand: header with pills and menu, then Look, Used by, Wallet IDs. */
export function BrandDetail({
  orgId,
  brandId,
  canManage,
}: {
  orgId: string;
  brandId: string;
  canManage: boolean;
}) {
  const navigate = useNavigate();
  const query = useBrand(orgId, brandId);
  const [ask, setAsk] = useState<BrandAsk>(null);
  const [moving, setMoving] = useState(false);
  const canMove = useCanMovePasses();
  const all = useBrands(orgId);
  const list = all.data?.pages.flatMap((p) => p.items) ?? [];
  const crumbs = [
    { label: 'Brand and channels', to: `/admin/o/${orgId}/brand`, search: { tab: 'brands' } },
    { label: query.data?.name ?? 'Brand' },
  ];
  if (query.isPending)
    return (
      <>
        <PageHeader title="Brand" breadcrumbs={crumbs} />
        <SkeletonDetail label="Loading brand" />
      </>
    );
  if (!query.data)
    return detailError(query, {
      entity: 'org',
      noun: 'Brand',
      to: `/admin/o/${orgId}/brand`,
      back: 'Brands',
      header: <PageHeader title="Brand" breadcrumbs={crumbs} />,
    });
  const brand = query.data;
  const canRetire = canManage && brand.apple && brand.apple.status !== 'retired';
  return (
    <>
      <PageHeader
        title={brand.name}
        breadcrumbs={crumbs}
        meta={
          <>
            <StatusPill
              status={`brand-${brand.status}`}
              tone={brand.status === 'active' ? 'success' : 'warning'}
            >
              {brand.status === 'active'
                ? 'Active'
                : brand.status === 'retiring'
                  ? 'Retiring'
                  : 'Archived'}
            </StatusPill>
            <Badge>{`${brand.passes} ${brand.passes === 1 ? 'pass' : 'passes'}`}</Badge>
          </>
        }
        actions={
          canManage && brand.status !== 'archived' ? (
            <>
              {canMove && list.length > 1 ? (
                <Button iconStart={<ArrowRightLeft aria-hidden />} onClick={() => setMoving(true)}>
                  Move passes
                </Button>
              ) : null}
              <MoreMenu>
                {canRetire ? (
                  <DropdownMenuItem onSelect={() => setAsk({ kind: 'retire', brand })}>
                    <ShieldOff aria-hidden />
                    Retire Apple ID
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem destructive onSelect={() => setAsk({ kind: 'archive', brand })}>
                  <Archive aria-hidden />
                  Archive brand
                </DropdownMenuItem>
              </MoreMenu>
            </>
          ) : undefined
        }
      />
      <div className="grid gap-4 @container md:grid-cols-2">
        <LookCard brand={brand} />
        <UsedByCard orgId={orgId} brand={brand} />
        <IdsCard brand={brand} />
      </div>
      {moving ? (
        <MovePassesDialog
          open
          onOpenChange={(o) => !o && setMoving(false)}
          orgId={orgId}
          brands={list}
          from={brandKey(brand)}
        />
      ) : null}
      <BrandDialogs
        orgId={orgId}
        ask={ask}
        onClose={() => setAsk(null)}
        onArchived={() =>
          void navigate({
            to: '/admin/o/$orgId/brand',
            params: { orgId },
            search: { tab: 'brands' },
          })
        }
      />
    </>
  );
}
