import { polarisProvider } from './polaris/index.ts';
import type { SignInProvider } from './types.ts';

export type { DiscoveredAccount, SignInProvider, SignInProviderMatch } from './types.ts';

/** Static until org SSO adds its folder (R2); `npm run gen` wiring comes with the second entry. */
export const SIGN_IN_PROVIDERS: readonly SignInProvider[] = [polarisProvider];
