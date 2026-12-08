import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { knownGroups } from '@/shared/contracts/scan-settings-read.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import {
  CUSTOMER_SHEET_COPY as COPY,
  CUSTOMER_LEVEL_NAMES,
  CUSTOMER_OUTCOME_NAMES,
  includedFromLabel,
} from '@/shared/copy/scan-customer.ts';
import { customerSampleView } from '@/shared/screen-sample-customer.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import type { PresetId } from '@/web/scan/marquee/content.ts';
import { Badge, StateView, toast } from '@/web/ui/index.ts';
import {
  type PresetCardSpec,
  PresetGallery,
  SettingsSheet,
  type SettingsView,
  withGroupSpecs,
} from '@/web/ui/settings/index.ts';
import { Skeleton } from '@/web/ui/skeleton.tsx';
import { useOrgTimeZone } from '../../settings/use-org-time-zone.ts';
import { scanningKeys } from '../queries.ts';
import { useUpdateScanner } from '../scanner-api.ts';
import { useUpdateSession, useUpdateSessionDevice } from '../sessions/api.ts';
import { type CustomerAt, customerKeys, useCustomerPresets, useCustomerView } from './api.ts';
import { CustomerFields } from './customer-fields.tsx';
import {
  buddyShown,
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
  deviceBody,
  EMPTY_DRAFT,
  localView,
  resetGroup,
  sessionBody,
  setGroup,
  settle,
  setupBody,
} from './draft.ts';
import { CUSTOMER_GROUP_SPECS, CUSTOMER_GROUP_TITLES, presetLabel, SCREEN_KEYS } from './groups.ts';

const OUTCOMES = [
  { value: 'ok', label: CUSTOMER_OUTCOME_NAMES.ok },
  { value: 'refused', label: CUSTOMER_OUTCOME_NAMES.refused },
];

const specIndex = (key: string) => CUSTOMER_GROUP_SPECS.findIndex((s) => s.key === key);

export interface CustomerSheetProps {
  at: CustomerAt;
  /** What is being set: the scanner, session or device name. */
  name: string;
  /** What the page holds for the level: scanner display, device overrides or session customer. */
  stored?: unknown;
  /** The revision of the row `stored` was read from (session `updatedAt`, device `configRevision`). */
  revision?: number;
  onSaved?: () => void;
}

/** The customer screen's settings, on the shared kit: one level, one draft, one save. */
export function CustomerSheet({ at, name, stored, revision, onSaved }: CustomerSheetProps) {
  const client = useQueryClient();
  const orgId = useOrgScope().orgId;
  const timeZone = useOrgTimeZone(orgId);
  const read = useCustomerView(at);
  const looks = useCustomerPresets('look');
  const [draft, setDraft] = useState<CustomerDraft>(EMPTY_DRAFT);
  const [showing, setShowing] = useState<'saved' | 'unsaved'>('unsaved');
  const [playKey, setPlayKey] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const updateScanner = useUpdateScanner(at.deviceId ?? '');
  const updateDevice = useUpdateSessionDevice(at.sessionId ?? '', at.deviceId ?? '');
  const updateSession = useUpdateSession(at.sessionId ?? '');
  const base = useMemo<SettingsView | undefined>(
    () =>
      read.data
        ? withGroupSpecs(
            {
              ...read.data,
              groups: knownGroups(read.data.groups, CUSTOMER_GROUP_SPECS).sort(
                (a, b) => specIndex(a.key) - specIndex(b.key),
              ),
            },
            CUSTOMER_GROUP_SPECS,
            CUSTOMER_GROUP_TITLES,
          )
        : undefined,
    [read.data],
  );
  const local = useMemo(() => {
    if (!base) return undefined;
    const view = localView(base, draft);
    // Scenes are Buddy's: no row while Buddy is off, with no control left behind.
    return buddyShown(view)
      ? view
      : { ...view, groups: view.groups.filter((g) => g.key !== 'scenes') };
  }, [base, draft]);
  if (read.isError) {
    return (
      <StateView state="failed" alert title={COPY.loadFailed} onRetry={() => read.refetch()} />
    );
  }
  if (!base || !local) return <Skeleton className="h-96 w-full" aria-label={COPY.loading} />;

  const dirty = changeCount(draft) > 0;
  const groupValue = (key: string) => local.groups.find((g) => g.key === key)?.value;
  const parentValue = (key: string) => local.groups.find((g) => g.key === key)?.parentValue;
  const inheritedGroup = (key: string) =>
    (local.groups.find((g) => g.key === key)?.source ?? at.level) !== at.level;
  const styleNow =
    [asRecord(groupValue('verdict')).style, asRecord(parentValue('verdict')).style].find(
      (x) => typeof x === 'string',
    ) ?? 'v1';
  const edit = (key: string) => (value: unknown) =>
    setDraft((d) => settle(base, setGroup(d, key, value)));
  const saving = updateScanner.isPending || updateDevice.isPending || updateSession.isPending;
  const stale = () => {
    setConflict(true);
    // The page's own copy of the row is stale too: it refetches with the view.
    void client.invalidateQueries({ queryKey: scanningKeys.all });
  };
  const save = async () => {
    // The revision belongs to the row `stored` was read from; a view read at another time is stale.
    const rowRevision = revision ?? base.revision;
    if (rowRevision !== base.revision) return stale();
    try {
      if (at.level === 'setup') {
        await updateScanner.mutateAsync(setupBody(at, base, draft, stored, rowRevision));
      } else if (at.level === 'device')
        await updateDevice.mutateAsync(deviceBody(at, base, draft, stored, rowRevision));
      else await updateSession.mutateAsync(sessionBody(at, base, draft, stored, rowRevision));
      setDraft(EMPTY_DRAFT);
      setConflict(false);
      await client.invalidateQueries({ queryKey: customerKeys.all });
      toast.success(COPY.saved);
      onSaved?.();
    } catch (cause) {
      if (isApiError(cause) && cause.status === 409) stale();
      else toast.error(cause, COPY.notSaved);
    }
  };
  const lookItems = looks.data?.items ?? [];
  const resolved = lookOf(base)?.auto?.resolved as PresetId | undefined;
  const cards: PresetCardSpec[] = lookItems.map((item) => ({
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
            <Badge tone="neutral">{CUSTOMER_LEVEL_NAMES[at.level]}</Badge>
          </div>
        }
        titles={CUSTOMER_GROUP_TITLES}
        look={
          <div data-tour="customer-look">
            {looks.isError ? (
              <StateView
                size="inline"
                state="failed"
                alert
                title={COPY.looksFailed}
                onRetry={() => looks.refetch()}
              />
            ) : looks.isPending ? (
              <Skeleton className="h-40 w-full" aria-label={COPY.look} />
            ) : lookItems.length === 0 ? (
              <StateView size="inline" art="frames" title={COPY.noLooks} />
            ) : (
              <PresetGallery
                label={COPY.look}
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
            )}
          </div>
        }
        summary={(key) => summaryOf(key, key === 'words' ? wordsOf(local) : groupValue(key))}
        band={{ keys: SCREEN_KEYS, tour: 'customer-screen' }}
        renderGroup={(key) => (
          <div data-tour={`customer-${key}`}>
            <CustomerFields
              field={key}
              value={groupValue(key)}
              parent={parentValue(key)}
              inherited={inheritedGroup(key)}
              session={at.level === 'session'}
              style={String(styleNow)}
              buddy={buddyShown(local)}
              timeZone={timeZone}
              onChange={edit(key)}
              onInvalid={setInvalid}
            />
          </div>
        )}
        gate={(group) => ({
          label: group.gate?.includedFrom
            ? includedFromLabel(PRESET_LABEL[group.gate.includedFrom])
            : COPY.addOn,
          actionLabel: COPY.compare,
          href: orgId ? `/admin/o/${orgId}/plan` : '/admin',
        })}
        preview={
          <CustomerPreview
            view={showing === 'saved' ? base : local}
            title={COPY.preview}
            playKey={playKey}
            draft={dirty ? { showing, onChange: setShowing } : undefined}
          />
        }
        previewTitle={COPY.preview}
        onOverride={(key) => setDraft((d) => setGroup(d, key, groupValue(key) ?? null))}
        onReset={(key) => setDraft((d) => settle(base, resetGroup(base, d, key)))}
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
        saveDisabled={invalid}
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
                  void client.invalidateQueries({ queryKey: scanningKeys.all });
                  void read.refetch();
                },
              }
            : undefined
        }
      />
    </div>
  );
}
