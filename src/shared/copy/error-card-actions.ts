/** The error card's audiences: Console admin, holder, door staff, developer. */
export type ErrorAudience = 'console' | 'holder' | 'staff' | 'developer';

export interface ErrorAction {
  id: string;
  label: string;
}

export interface ErrorCardCopy {
  title: string;
  sentence: string;
  primary: ErrorAction | null;
  secondary: ErrorAction | null;
}

export type Override = Partial<ErrorCardCopy>;

export const act = (id: string, label: string): ErrorAction => ({ id, label });
export const BACK = act('back', 'Go back');
export const OVERVIEW = act('home', 'Go to Overview');
export const MY_PASSES = act('home', 'Go to My passes');
export const SCANNING = act('home', 'Back to scanning');
export const SCAN = act('scan', 'Scan again');
export const ENTER = act('enter-code', 'Enter code');
export const RETRY = act('retry', 'Try again');
export const NOW = act('retry', 'Try now');
export const RELOAD = act('reload', 'Reload');
export const STATUS = act('status', 'Status page');
export const DOCS = act('docs', 'Error reference');
export const LOG = act('request-log', 'Request log');
export const SWITCH = act('switch-account', 'Sign in as someone else');
export const SIGN_IN = act('sign-in', 'Sign in');
export const NOT_READ = 'That did not go through';
export const SCAN_OR_TYPE = 'Scan again, or type the code.';

export const base = (
  title: string,
  sentence: string,
  primary: ErrorAction | null,
  secondary: ErrorAction | null,
): ErrorCardCopy => ({ title, sentence, primary, secondary });

export interface Row {
  base: ErrorCardCopy;
  holder?: Override;
  staff?: Override;
  developer?: Override;
}

export const o = (
  title: string | null,
  sentence: string | null,
  primary?: ErrorAction | null,
  secondary?: ErrorAction | null,
): Override => ({
  ...(title === null ? {} : { title }),
  ...(sentence === null ? {} : { sentence }),
  ...(primary === undefined ? {} : { primary }),
  ...(secondary === undefined ? {} : { secondary }),
});

export const REQUEST = base(
  'PassBook could not read that request',
  'Go back and try again.',
  BACK,
  OVERVIEW,
);
