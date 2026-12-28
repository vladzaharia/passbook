import { validateInput } from '../../../passkit/build.ts';
import { applyDefaults } from '../../../passkit/template/manifest.ts';
import type { Personalization } from '../../../passkit/types.ts';
import type { SharingCondition } from '../../../shared/contracts/profile-sharing.ts';
import { requiredCondition } from '../../../shared/copy/profile-sharing.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { type Ids, sha256Base64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from '../passes/builder.ts';
import { createPassRow } from '../passes/create.ts';
import type { JoinKeys } from '../passes/create-types.ts';
import { passLinkToken } from '../passes/pass-links.ts';
import { preparePassProfilePolicies } from '../passes/profile-policies.ts';
import { activeRelease } from '../templates/releases.ts';
import { type JoinReadiness, joinReadiness } from './readiness.ts';
import type { PublicLink } from './repo-issues.ts';

/** The release a public card is built on and what the form asks of it; null when the link cannot open. */
export interface OpenRelease {
  version: string;
  sharing?: { conditions: SharingCondition[]; digest: string };
  readiness: JoinReadiness;
  template: Awaited<ReturnType<typeof resolveTemplate>>;
  /** The brand of the Live release: the page and the card speak for it; null is the org. */
  brandId: string | null;
}

/** The active release of the link's mode (never another mode's) when it can take public sign-ups. */
export async function openRelease(
  ctx: ServiceContext,
  link: PublicLink,
): Promise<OpenRelease | null> {
  const release = await activeRelease(ctx, link.templateId, link.orgId, link.mode, 'apple');
  if (!release) return null;
  const template = await resolveTemplate(ctx, link.orgId, link.templateId, release.version);
  const readiness = joinReadiness(template.manifest, link.nameInput);
  if (readiness.issues.length > 0) return null;
  const policies = await preparePassProfilePolicies(ctx, link.orgId, link.mode, template.manifest);
  const required = policies.filter((pin) => pin.required);
  const sharing = required.length
    ? {
        conditions: required.map((pin) => requiredCondition(pin.policy, pin.askAt)),
        digest: await sha256Base64Url(
          JSON.stringify([
            link.orgId,
            link.mode,
            link.templateId,
            release.version,
            required.map((pin) => [pin.termsJson, pin.askAt]),
          ]),
        ),
      }
    : undefined;
  return {
    version: release.version,
    readiness,
    template,
    brandId: release.brandId ?? null,
    ...(sharing ? { sharing } : {}),
  };
}

/** Ten random digits, zero padded. */
const tenDigits = (ids: Ids) => ids.code(10);

/**
 * The only inputs a public card has: each top-level schema default, the name in the one input the link
 * asks it for, and a generated ten-digit value for every required input nobody asks. Nothing comes from the
 * template's sample or from any other form field. Throws a build error when the schema still refuses it.
 */
export function assembleInput(
  open: OpenRelease,
  name: string | undefined,
  ids: Ids,
): Personalization {
  const { readiness, template } = open;
  const input = applyDefaults(template.manifest, {});
  if (readiness.nameInput !== null && name !== undefined) input[readiness.nameInput] = name;
  for (const g of readiness.generated) input[g.key] = tenDigits(ids);
  validateInput(template, input);
  return input;
}

export interface JoinCard {
  /** The plain download token of the new pass: `/p/<token>`. */
  token: string;
}

/** Builds, signs and stores the card under the link's grant; the caps and the duplicate rule commit with it. */
export async function createJoinCard(
  ctx: ServiceContext,
  link: PublicLink,
  open: OpenRelease,
  input: Personalization,
  o: { email: string | null; mail: boolean; orgDailyCap: number; keys: JoinKeys },
): Promise<JoinCard> {
  const pass = await createPassRow(ctx, {
    orgId: link.orgId,
    templateId: link.templateId,
    templateVersion: open.version,
    input,
    holderEmail: o.email,
    sendEmail: o.mail && o.email !== null,
    source: 'manual',
    mode: link.mode,
    execution: {
      kind: 'join',
      linkId: link.id,
      generation: link.generation,
      orgDailyCap: o.orgDailyCap,
    },
    actor: { type: 'system', id: `join:${link.id}` },
    joinKeys: o.keys,
  });
  const token = await passLinkToken(ctx, pass, 'view');
  // A card made just now has no badge link: a null here is a refusal, never a missing token.
  if (!token) throw new ForbiddenError();
  return { token };
}
