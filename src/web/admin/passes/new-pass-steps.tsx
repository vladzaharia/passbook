import { Link } from '@tanstack/react-router';
import { Mail, MailX, Plus } from 'lucide-react';
import { type CSSProperties, type ReactNode, useId } from 'react';
import { cn } from '../../lib/cn.ts';
import { ENTITY } from '../../lib/entities.ts';
import { useMediaQuery } from '../../lib/media.ts';
import { useArrival } from '../../lib/motion.ts';
import {
  Button,
  ChoiceGroup as Choices,
  EntityAvatar,
  FormField,
  Input,
  OptionTile,
  Skeleton,
  SkeletonRows,
  SkeletonTileGrid,
  StateView,
} from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { LinkedBlueprint } from './new-pass-blueprint.tsx';
import { useReleasedPreview } from './new-pass-preview.tsx';
import { PassPreview } from './pass-preview.tsx';
import { type GroupableTemplate, groupTemplates } from './template-groups.ts';

export interface OrgOption {
  id: string;
  name: string;
  slug: string;
  branding: { accent?: string | undefined };
}

/** Tiles lay out on their own width: a column drops before a name truncates. */
const TILE_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3';
/** A still and a name only (the stage has the rest): narrower tiles, more to a row. */
const NAME_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-3';

/** A required choice: the group is invalid and says so under the tiles until one is picked. */
function TileGrid({
  label,
  error,
  className,
  children,
}: {
  label: string;
  error?: string | undefined;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <div
        role="radiogroup"
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? id : undefined}
        className={className ?? TILE_GRID}
      >
        {children}
      </div>
      {error ? (
        <p id={id} className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function OrgStep({
  orgs,
  loading,
  error,
  orgId,
  onSelect,
  onCommit,
  choiceError,
}: {
  orgs: OrgOption[];
  loading: boolean;
  error: unknown;
  orgId: string | undefined;
  onSelect: (id: string) => void;
  onCommit: (id: string) => void;
  /** Next was pressed with nothing chosen. */
  choiceError?: string | undefined;
}) {
  if (loading) return <SkeletonRows rows={3} label="Loading organizations" />;
  if (error) return <QueryFailed subject="organizations" compact error={error} />;
  if (orgs.length === 0) return <StateView art="building" title="No active organizations" />;
  return (
    <TileGrid label="Organization" error={choiceError}>
      {orgs.map((o) => (
        <OptionTile
          key={o.id}
          name="org"
          value={o.id}
          checked={o.id === orgId}
          onSelect={onSelect}
          onCommit={onCommit}
          media={
            <EntityAvatar kind="org" id={o.id} name={o.name} accent={o.branding.accent} size={40} />
          }
          label={o.name}
          description={o.slug}
        />
      ))}
    </TileGrid>
  );
}

function TemplateStill({
  id,
  orgId,
  version,
  principalId,
  mode,
}: {
  id: string;
  orgId: string;
  version: string;
  principalId: string;
  mode: 'live' | 'test';
}) {
  const preview = useReleasedPreview({ templateId: id, orgId, version, principalId, mode });
  return (
    <div aria-hidden inert className="pointer-events-none w-10 shrink-0">
      {preview.data ? (
        <PassPreview
          passJson={preview.data.passJson}
          assetBaseUrl={preview.data.assetBaseUrl}
          assetNames={preview.data.assetNames}
          still
        />
      ) : preview.isError ? (
        <span className="block aspect-[320/420] w-full rounded-sm border border-border" />
      ) : (
        <Skeleton className="aspect-[320/420] w-full rounded-sm" />
      )}
    </div>
  );
}

/** Template tiles grouped by scope: the org's own, then Shared. */
export function TemplateStep({
  templates,
  orgId,
  orgName,
  principalId,
  mode,
  loading,
  error,
  hasMore,
  onRetry,
  templateId,
  onSelect,
  onCommit,
  choiceError,
}: {
  /** Each with the release a pass would be made from: its tile shows that card. */
  templates: (GroupableTemplate & { id: string; version: string })[];
  orgId: string | undefined;
  principalId: string | undefined;
  mode: 'live' | 'test';
  /** Names the org's group when a summary lacks it. */
  orgName?: string | undefined;
  loading: boolean;
  error: unknown;
  hasMore: boolean;
  onRetry: () => Promise<unknown>;
  templateId: string | undefined;
  onSelect: (id: string) => void;
  onCommit: (id: string) => void;
  /** Next was pressed with nothing chosen. */
  choiceError?: string | undefined;
}) {
  const arrived = useArrival(loading);
  const staged = useMediaQuery('(min-width: 1024px)');
  if (loading) return <SkeletonTileGrid label="Loading templates" />;
  if (error) return <QueryFailed subject="templates" compact error={error} onRetry={onRetry} />;
  const browse = (
    <Button asChild variant="outline" size="sm">
      <Link to="/admin/blueprints">Browse blueprints</Link>
    </Button>
  );
  if (templates.length === 0)
    return (
      <div className="flex flex-col gap-6">
        <LinkedBlueprint orgId={orgId} listed={templates} />
        <StateView
          art="template"
          title={
            hasMore
              ? 'No eligible templates on this page'
              : 'No eligible templates for this organization and mode'
          }
          action={browse}
        />
      </div>
    );
  let i = 0;
  const groups = groupTemplates(templates, orgName);
  return (
    <TileGrid label="Template" error={choiceError} className="flex flex-col gap-6">
      <LinkedBlueprint orgId={orgId} listed={templates} />
      {groups.map((g) => (
        <fieldset key={g.key} className="min-w-0">
          <legend
            className={cn(
              'text-xs font-medium text-fg-muted',
              groups.length === 1 ? 'sr-only' : 'mb-3',
            )}
          >
            {g.label}
          </legend>
          <div className={cn(staged ? NAME_GRID : TILE_GRID, arrived && 'wl-stagger')}>
            {g.items.map(({ template: t, name }) => (
              <div key={t.id} style={{ '--i': i++ } as CSSProperties}>
                <OptionTile
                  name="template"
                  value={t.id}
                  checked={t.id === templateId}
                  onSelect={onSelect}
                  onCommit={onCommit}
                  media={
                    orgId && principalId && t.version ? (
                      <TemplateStill
                        id={t.id}
                        orgId={orgId}
                        version={t.version}
                        principalId={principalId}
                        mode={mode}
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="flex aspect-[320/420] w-10 shrink-0 items-center justify-center rounded-sm border border-border bg-surface-sunken text-fg-subtle"
                      >
                        <ENTITY.template.icon className="size-4" />
                      </span>
                    )
                  }
                  label={name}
                  className="h-full items-center p-3"
                />
              </div>
            ))}
          </div>
        </fieldset>
      ))}
      {/* Enters with the rows, so it does not sit alone while they rise. */}
      <div className={cn(arrived && 'wl-stagger')}>
        <Link
          to="/admin/templates/new"
          style={{ '--i': i } as CSSProperties}
          className="flex min-h-14 items-center gap-3 rounded-lg border border-dashed border-border-strong p-3 text-sm font-medium text-fg-muted wl-colors hover:border-accent hover:text-accent-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11"
        >
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-dashed border-current">
            <Plus aria-hidden className="size-4" />
          </span>
          New template
        </Link>
      </div>
    </TileGrid>
  );
}

/** Holder: an optional email, and whether to send the pass there now. */
export function HolderStep({
  email,
  onEmail,
  error,
  valid,
  send,
  onSend,
}: {
  email: string;
  onEmail: (email: string) => void;
  error: string | undefined;
  valid: boolean;
  send: boolean;
  onSend: (send: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <FormField label="Holder email" error={error}>
        {(c) => (
          <Input
            {...c}
            type="email"
            autoComplete="off"
            value={email}
            onChange={(e) => onEmail(e.target.value)}
          />
        )}
      </FormField>
      <Choices
        label="Send"
        idPrefix="holder-send"
        value={send && valid ? 'email' : 'none'}
        onChange={(v) => onSend(v === 'email')}
        sections={[
          {
            options: [
              {
                value: 'email',
                label: 'Email it now',
                icon: Mail,
                ...(valid
                  ? {}
                  : { tag: { icon: MailX, text: 'Needs a holder email', tone: 'warn' as const } }),
              },
              { value: 'none', label: 'Do not send', icon: MailX },
            ],
          },
        ]}
      />
    </div>
  );
}
