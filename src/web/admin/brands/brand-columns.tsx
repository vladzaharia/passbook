import { Link } from '@tanstack/react-router';
import { Archive, ShieldOff } from 'lucide-react';
import type { Brand } from '@/shared/contracts/brands.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import { RowActions } from '@/web/ui/index.ts';
import { IdPill } from './id-pills.tsx';

export interface BrandColumnsOptions {
  orgId: string;
  canManage: boolean;
  onRetire: (brand: Brand) => void;
  onArchive: (brand: Brand) => void;
}

/** Brand, Apple, Google, Templates, Passes, menu. The org row has no menu: it is the default brand. */
export function brandColumns({
  orgId,
  canManage,
  onRetire,
  onArchive,
}: BrandColumnsOptions): DataColumnDef<Brand, never>[] {
  return [
    {
      header: 'Brand',
      id: 'brand',
      cell: ({ row }) => {
        const b = row.original;
        const name = b.id ? (
          <Link
            to="/admin/o/$orgId/brand/brands/$brandId"
            params={{ orgId, brandId: b.id }}
            className="font-medium text-fg-strong hover:underline"
          >
            {b.name}
          </Link>
        ) : (
          <Link
            to="/admin/o/$orgId/brand"
            params={{ orgId }}
            className="font-medium text-fg-strong hover:underline"
          >
            {b.name}
          </Link>
        );
        return (
          <div className="min-w-0">
            <span className="flex min-w-0 items-baseline gap-2">
              {name}
              {b.default ? (
                <span className="shrink-0 text-xs font-normal text-fg-muted">Default</span>
              ) : null}
            </span>
            {b.apple ? (
              <code className="block truncate font-mono text-xs text-fg-muted">
                {b.apple.passTypeIdentifier}
              </code>
            ) : null}
          </div>
        );
      },
    },
    {
      header: 'Apple',
      id: 'apple',
      meta: { nowrap: true },
      cell: ({ row }) => <IdPill id={row.original.apple} brandStatus={row.original.status} />,
    },
    {
      header: 'Google',
      id: 'google',
      meta: { nowrap: true },
      cell: ({ row }) => <IdPill id={row.original.google} brandStatus={row.original.status} />,
    },
    {
      header: 'Templates',
      id: 'templates',
      meta: { nowrap: true, numeric: true },
      cell: ({ row }) => row.original.templates,
    },
    {
      header: 'Passes',
      id: 'passes',
      meta: { nowrap: true, numeric: true },
      cell: ({ row }) => row.original.passes,
    },
    {
      header: () => <span className="sr-only">Actions</span>,
      id: 'actions',
      meta: { nowrap: true },
      cell: ({ row }) => {
        const b = row.original;
        if (!canManage || !b.id) return null;
        return (
          <RowActions
            label={`Actions for ${b.name}`}
            actions={[
              ...(b.apple && b.apple.status !== 'retired'
                ? [{ label: 'Retire Apple ID', icon: ShieldOff, onSelect: () => onRetire(b) }]
                : []),
              {
                label: 'Archive brand',
                icon: Archive,
                destructive: true,
                onSelect: () => onArchive(b),
              },
            ]}
          />
        );
      },
    },
  ];
}
