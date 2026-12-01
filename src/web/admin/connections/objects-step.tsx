import type { z } from 'zod';
import {
  type ConnectorInfoSchema,
  RECIPE_CONNECTOR,
  type RecipeId,
} from '@/shared/contracts/connections.ts';
import { OptionTile } from '../../ui/index.ts';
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

/** The Objects step: one object per connection. */
export function ObjectsStep({
  info,
  recipe,
  onChoose,
}: {
  info: Connector | undefined;
  recipe: RecipeId | undefined;
  /** A sender id; the wizard seeds the mapping from it. */
  onChoose: (id: string) => void;
}) {
  const choices = objectChoices(info, recipe);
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
