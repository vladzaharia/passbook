import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { MARQUEE_PRESETS } from '@/shared/contracts/scan-customer-display.ts';
import { knownGroups } from '@/shared/contracts/scan-settings-read.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { customerSampleView } from '@/shared/screen-sample-customer.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import type { PresetId } from '@/web/scan/marquee/content.ts';
import { Badge, ErrorState, toast } from '@/web/ui/index.ts';
import {
  type PresetCardSpec,
  PresetGallery,
  SettingsSheet,
  type SettingsView,
  withGroupSpecs,
} from '@/web/ui/settings/index.ts';
import { Skeleton } from '@/web/ui/skeleton.tsx';
import { useUpdateScanner } from '../scanner-api.ts';
import { useUpdateSession, useUpdateSessionDevice } from '../sessions/api.ts';
import {
  type CustomerAt,
  customerKeys,
  getCustomerView,
  useCustomerPresets,
  useCustomerView,
} from './api.ts';
import { ModulesFields, VerdictFields } from './customer-editors.tsx';
import { RoutesFields, TimingFields, WordsFields } from './customer-editors-text.tsx';
import {
  CustomerPreview,
  LazyMarqueePreview,
  lookExtras,
  lookOf,
  wordsOf,
} from './customer-preview.tsx';
import { summaryOf } from './customer-summary.ts';
import {
  applyLook,
  asRecord,
  type CustomerDraft,
  changeCount,
  EMPTY_DRAFT,
  localView,
  resetGroup,
  saveBody,
  setGroup,
} from './draft.ts';
import {
  CUSTOMER_GROUP_SPECS,
  CUSTOMER_GROUP_TITLES,
  LOOK_REPLACES,
  presetLabel,
} from './groups.ts';

const LEVEL_NAME = { setup: 'Scanner', session: 'Session', device: 'Device' } as const;
const OUTCOMES = [
  { value: 'ok', label: 'Ready' },
  { value: 'refused', label: 'Refused' },
];

export interface CustomerSheetProps {
  at: CustomerAt;
  /** What is being set: the scanner, session or device name. */
  name: string;
  /** What the page holds for the level: scanner display, device overrides or session customer. */
  stored?: unknown;
  onSaved?: () => void;
}

/** The customer screen's settings, on the shared kit: one level, one draft, one save. */
export function CustomerSheet({ at, name, stored, onSaved }: CustomerSheetProps) {
  const client = useQueryClient();
  const orgId = useOrgScope().orgId;
  const read = useCustomerView(at);
  const looks = useCustomerPresets('look');
  const [draft, setDraft] = useState<CustomerDraft>(EMPTY_DRAFT);
  const [showing, setShowing] = useState<'saved' | 'unsaved'>('unsaved');
  const [playKey, setPlayKey] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const updateScanner = useUpdateScanner(at.deviceId ?? '');
  const updateDevice = useUpdateSessionDevice(at.sessionId ?? '', at.deviceId ?? '');
  const updateSession = useUpdateSession(at.sessionId ?? '');
  const base = useMemo<SettingsView | undefined>(
    () =>
      read.data
        ? withGroupSpecs(
            { ...read.data, groups: knownGroups(read.data.groups, CUSTOMER_GROUP_SPECS) },
            CUSTOMER_GROUP_SPECS,
            CUSTOMER_GROUP_TITLES,
          )
        : undefined,
    [read.data],
  );
  const local = useMemo(() => (base ? localView(base, draft) : undefined), [base, draft]);
  if (read.isError) {
    return (
      <ErrorState error={read.error} subject="screen settings" onRetry={() => read.refetch()} />
    );
  }
  if (!base || !local)
    return <Skeleton className="h-96 w-full" aria-label="Loading screen settings" />;

  const dirty = changeCount(draft) > 0;
  const groupValue = (key: string) => local.groups.find((g) => g.key === key)?.value;
  const parentValue = (key: string) => local.groups.find((g) => g.key === key)?.parentValue;
  const inheritedGroup = (key: string) =>
    (local.groups.find((g) => g.key === key)?.source ?? at.level) !== at.level;
  const styleNow =
    [asRecord(groupValue('verdict')).style, asRecord(parentValue('verdict')).style].find(
      (x) => typeof x === 'string',
    ) ?? 'v1';
  const edit = (key: string) => (value: unknown) => setDraft((d) => setGroup(d, key, value));
  const saving = updateScanner.isPending || updateDevice.isPending || updateSession.isPending;
  const save = async () => {
    const body = saveBody(at, base, draft, stored, base.revision);
    try {
      if (at.level === 'setup') {
        // The scanner PATCH carries no revision, so a changed level is caught by reading it again.
        const fresh = await getCustomerView(at);
        if (fresh.revision !== base.revision) {
          setConflict(true);
          return;
        }
        await updateScanner.mutateAsync(body as never);
      } else if (at.level === 'device') await updateDevice.mutateAsync(body as never);
      else await updateSession.mutateAsync(body as never);
      setDraft(EMPTY_DRAFT);
      setConflict(false);
      await client.invalidateQueries({ queryKey: customerKeys.all });
      toast.success('Screen settings saved');
      onSaved?.();
    } catch (cause) {
      if (isApiError(cause) && cause.status === 409) setConflict(true);
      else toast.error(cause, 'Screen settings not saved');
    }
  };
  const lookItems = looks.data?.items ?? [];
  const ids = lookItems.length
    ? lookItems
    : MARQUEE_PRESETS.map((id) => ({ id, replaces: [...LOOK_REPLACES] }));
  const resolved = lookOf(base)?.auto?.resolved as PresetId | undefined;
  const cards: PresetCardSpec[] = ids.map((item) => ({
    id: item.id,
    label: presetLabel(item.id),
    preview: (outcome) => (
      <LazyMarqueePreview
        view={customerSampleView(outcome === 'ok' ? 'in' : 'desk', {
          words: lookExtras(local).words ?? {},
        })}
        look={lookExtras(local)}
        preset={item.id as PresetId | 'auto'}
        resolved={resolved}
      />
    ),
    replaces: item.replaces.map((key) => ({ key, label: CUSTOMER_GROUP_TITLES[key] ?? key })),
  }));
  const look = lookOf(local);
  return (
    <div data-tour="customer-sheet">
      <SettingsSheet
        contained
        view={local}
        header={
          <div className="flex min-h-9 flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold text-fg-strong">{name}</h2>
            <Badge tone="neutral">{LEVEL_NAME[at.level]}</Badge>
          </div>
        }
        titles={CUSTOMER_GROUP_TITLES}
        look={
          <div data-tour="customer-look">
            <PresetGallery
              label="Look"
              outcomes={OUTCOMES}
              presets={cards}
              current={
                look ? { id: look.id, edited: draft.preset !== null || look.edited } : undefined
              }
              onApply={(id) => {
                setDraft((d) =>
                  applyLook(
                    base,
                    d,
                    id,
                    cards.find((c) => c.id === id)?.replaces.map((r) => r.key) ?? [],
                  ),
                );
                setPlayKey(id);
              }}
            />
          </div>
        }
        summary={(key) => summaryOf(key, key === 'words' ? wordsOf(local) : groupValue(key))}
        renderGroup={(key) => (
          <div data-tour={`customer-${key}`}>
            {key === 'modules' ? (
              <ModulesFields value={groupValue(key)} onChange={edit(key)} />
            ) : key === 'verdict' ? (
              <VerdictFields
                value={groupValue(key)}
                onChange={edit(key)}
                parent={parentValue(key)}
                inherited={inheritedGroup(key)}
              />
            ) : key === 'words' ? (
              <WordsFields
                value={groupValue(key)}
                onChange={edit(key)}
                session={at.level === 'session'}
                parent={parentValue(key)}
                style={String(styleNow)}
              />
            ) : key === 'routes' ? (
              <RoutesFields value={groupValue(key)} onChange={edit(key)} />
            ) : key === 'timing' ? (
              <TimingFields value={groupValue(key)} onChange={edit(key)} />
            ) : null}
          </div>
        )}
        gate={(group) => ({
          label: group.gate?.includedFrom
            ? `Included from ${PRESET_LABEL[group.gate.includedFrom]}`
            : 'Add-on',
          actionLabel: 'Compare plans',
          href: orgId ? `/admin/o/${orgId}/plan` : '/admin',
        })}
        preview={
          <CustomerPreview
            view={showing === 'saved' ? base : local}
            title="As guests see it"
            playKey={playKey}
            draft={dirty ? { showing, onChange: setShowing } : undefined}
          />
        }
        previewTitle="As guests see it"
        onOverride={(key) => setDraft((d) => setGroup(d, key, groupValue(key) ?? null))}
        onReset={(key) => setDraft((d) => resetGroup(base, d, key))}
        onResetAll={() =>
          setDraft((d) =>
            base.groups
              .filter((g) => g.source === base.level)
              .reduce((acc, g) => resetGroup(base, acc, g.key), d),
          )
        }
        dirty={dirty}
        changes={changeCount(draft)}
        saving={saving}
        onSave={() => void save()}
        onDiscard={() => {
          setDraft(EMPTY_DRAFT);
          setConflict(false);
        }}
        conflict={
          conflict
            ? {
                onReload: () => {
                  setDraft(EMPTY_DRAFT);
                  setConflict(false);
                  void read.refetch();
                },
              }
            : undefined
        }
      />
    </div>
  );
}
