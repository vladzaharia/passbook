import type { SignInAmr } from '../../../../shared/sign-in.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { polarisProvider } from './polaris/index.ts';
import type { SignInProvider, SignInProviderMatch } from './types.ts';

/** Static until org SSO adds its folder (R2); `npm run gen` wiring comes with the second entry. */
export const SIGN_IN_PROVIDERS: readonly SignInProvider[] = [polarisProvider];

/** The provider a session signed in through (oidc, magic_link, breakglass: Polaris ID; the org IdP joins with R2). */
export async function providerForSession(
  _ctx: ServiceContext,
  _session: { amr: SignInAmr },
): Promise<SignInProviderMatch> {
  return polarisProvider.forSession();
}
