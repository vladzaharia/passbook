/** Blueprints that left the build, and the one each folded into. Org templates made from them keep their lineage. */
export const RETIRED_BLUEPRINTS: Readonly<Record<string, string>> = {
  'starter-poster-generic': 'starter-generic',
};

const BAKED = 'baked:';

/** The blueprint to use for an id that may be retired, with or without the `baked:` prefix; any other id comes back as it is. */
export function currentBlueprintId(id: string): string {
  const prefix = id.startsWith(BAKED) ? BAKED : '';
  const bare = id.slice(prefix.length);
  return Object.hasOwn(RETIRED_BLUEPRINTS, bare) ? prefix + RETIRED_BLUEPRINTS[bare] : id;
}
