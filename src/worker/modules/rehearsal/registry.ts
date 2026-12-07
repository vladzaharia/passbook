import { KIT_BUILDERS, PRACTICE_KINDS } from '../../../generated/rehearsal-kit.ts';
import type { KitBuilder, PracticeKind } from './types.ts';

type Loaders<T> = Readonly<Record<string, () => Promise<T>>>;

/** The generated loaders; tests pass their own. */
export interface PracticeRegistry {
  kinds: Loaders<{ practiceKind: PracticeKind }>;
  kit: Loaders<{ kitBuilder: KitBuilder }>;
}

export const defaultRegistry: PracticeRegistry = {
  kinds: PRACTICE_KINDS as unknown as PracticeRegistry['kinds'],
  kit: KIT_BUILDERS as unknown as PracticeRegistry['kit'],
};

export async function kindOf(
  registry: PracticeRegistry,
  kind: string,
): Promise<PracticeKind | null> {
  const load = registry.kinds[kind];
  return load ? (await load()).practiceKind : null;
}

export async function builderOf(
  registry: PracticeRegistry,
  piece: string,
): Promise<KitBuilder | null> {
  const load = registry.kit[piece.split(':')[0] as string];
  return load ? (await load()).kitBuilder : null;
}
