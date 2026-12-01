import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { z } from 'zod';
import {
  type ConnectorInfoSchema,
  RECIPE_CONNECTOR,
  type RecipeId,
} from '@/shared/contracts/connections.ts';
import {
  type ConnectorObject,
  ConnectorObjectListSchema,
} from '@/shared/contracts/connections-objects.ts';
import { api } from '../../lib/api.ts';
import { CheckboxField, OptionTile } from '../../ui/index.ts';
import { connectionKeys } from './api.ts';
import { senderIcon } from './connector-tiles.ts';

type Connector = z.infer<typeof ConnectorInfoSchema>;

export interface ObjectChoice {
  id: string;
  label: string;
  line: string;
}

/**
 * What the connector can read, as far as the API declares it: a vendor's senders (Shopify orders,
 * Shopify customers) are its objects; any other connector reads one. The chosen sender is stored in
 * `config.recipe`.
 */
export function objectChoices(
  info: Connector | undefined,
  recipe: RecipeId | undefined,
): ObjectChoice[] {
  if (!info) return [];
  const own = recipe && recipe !== 'custom' ? RECIPE_CONNECTOR[recipe] : undefined;
  // A vendor connector picked by itself offers its own senders; a sender pick offers its siblings.
  const vendor = info.type !== 'webhook-push';
  const senders = info.recipes.filter(
    (r) =>
      r.id !== 'custom' && r.entitled !== false && (own ? RECIPE_CONNECTOR[r.id] === own : vendor),
  );
  if (senders.length > 0) {
    return senders.map((r) => ({ id: r.id, label: r.label, line: r.line ?? '' }));
  }
  const fields = Object.keys(info.outputFields).length;
  return [
    {
      id: info.type,
      label: info.displayName,
      line: fields > 0 ? `${fields} fields` : info.description,
    },
  ];
}

/** What the connector type can sync: `GET /connectors/{type}/objects`. */
export function useConnectorObjects(type: string | undefined, orgId: string | undefined) {
  return useQuery({
    queryKey: [...connectionKeys.connectors, 'objects', orgId ?? null, type],
    enabled: Boolean(type && orgId),
    queryFn: ({ signal }) =>
      api.get(`/api/v1/connectors/${type}/objects`, ConnectorObjectListSchema, {
        query: { orgId },
        signal,
      }),
  });
}

/** The keys a connection syncs when nothing is toggled: the required ones and the sender's own. */
export function defaultObjectKeys(items: ConnectorObject[], recipe: RecipeId | undefined) {
  const own =
    items.length === 1 ? items[0]?.key : items.find((o) => recipe?.endsWith(`-${o.key}`))?.key;
  return items.filter((o) => o.required || o.key === own).map((o) => o.key);
}

/** The step's state: the endpoint's objects, and what the person toggled (nothing: the defaults). */
export function useWizardObjects(
  type: string | undefined,
  orgId: string | undefined,
  info: Connector | undefined,
) {
  const items = useConnectorObjects(type, orgId).data?.items ?? [];
  const [picked, setPicked] = useState<string[]>();
  const objects = usesChecklist(items, info)
    ? (picked ?? defaultObjectKeys(items, undefined))
    : undefined;
  return { items, objects, onObjects: setPicked, reset: () => setPicked(undefined) };
}

/** A connector without senders that lists several objects: each is toggled on Objects. */
export const usesChecklist = (items: ConnectorObject[], info: Connector | undefined): boolean =>
  items.length > 1 && !info?.recipes.some((r) => r.id !== 'custom');

/** The Objects step: a sender is one object; a connector with a list of objects offers each. */
export function ObjectsStep({
  info,
  recipe,
  onChoose,
  items,
  selected,
  onSelected,
}: {
  info: Connector | undefined;
  recipe: RecipeId | undefined;
  /** A sender id; the wizard seeds the mapping from it. */
  onChoose: (id: string) => void;
  /** The endpoint's objects; empty falls back to the sender choice in `config.recipe`. */
  items: ConnectorObject[];
  selected: string[];
  onSelected: (keys: string[]) => void;
}) {
  const choices = objectChoices(info, recipe);
  if (usesChecklist(items, info)) {
    return (
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="sr-only">Objects</legend>
        {items.map((o) => (
          <div key={o.key}>
            <CheckboxField
              label={o.label}
              checked={o.required || selected.includes(o.key)}
              disabled={o.required}
              onCheckedChange={(on) =>
                onSelected(on === true ? [...selected, o.key] : selected.filter((k) => k !== o.key))
              }
            />
            {o.scope ? <p className="pl-6 text-sm text-fg-muted">Needs {o.scope}</p> : null}
          </div>
        ))}
      </fieldset>
    );
  }
  const chosen = recipe && choices.some((c) => c.id === recipe) ? recipe : choices[0]?.id;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
        <legend className="sr-only">Objects</legend>
        {choices.map((c) => (
          <OptionTile
            key={c.id}
            name="object"
            value={c.id}
            label={c.label}
            description={c.line}
            icon={senderIcon(c.id)}
            checked={chosen === c.id}
            onSelect={onChoose}
          />
        ))}
      </fieldset>
      <p className="text-sm text-fg-muted">One object per connection</p>
    </div>
  );
}
