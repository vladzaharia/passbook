import {
  act,
  BACK,
  base,
  DOCS,
  ENTER,
  MY_PASSES,
  NOT_READ,
  NOW,
  OVERVIEW,
  o,
  RELOAD,
  REQUEST,
  RETRY,
  type Row,
  SCAN,
  SCAN_OR_TYPE,
  SCANNING,
  SIGN_IN,
  STATUS,
  SWITCH,
} from './error-card-actions';

export const ROWS: Record<string, Row> = {
  'bad-request': {
    base: REQUEST,
    holder: o(NOT_READ, null, BACK, MY_PASSES),
    staff: o(NOT_READ, SCAN_OR_TYPE, SCAN, ENTER),
    developer: o('Bad request', 'The request could not be parsed. Check the body and headers.'),
  },
  'sign-in': {
    base: base(
      'Sign in to continue',
      'You will come back to this page.',
      act('sign-in', 'Sign in with Polaris ID'),
      null,
    ),
    holder: o('Sign in to see this', 'Use the email your pass was sent to.', SIGN_IN),
    staff: o('Scanner signed out', 'Sign in again, or get a Greenlight to let them in.', SIGN_IN),
    developer: o(
      'Unauthenticated',
      'Send a valid API key in the Authorization header.',
      DOCS,
      SIGN_IN,
    ),
  },
  'not-allowed': {
    base: base(
      'You do not have access',
      'Ask an owner of this organization for access, or sign in as someone else.',
      OVERVIEW,
      SWITCH,
    ),
    holder: o(null, 'This page belongs to another account.', MY_PASSES, SWITCH),
    staff: o(
      'Not allowed',
      'This device can’t do that. Get a Greenlight.',
      SCANNING,
      act('manager-code', 'Enter PIN'),
    ),
    developer: o('Forbidden', 'The key’s role or scope does not cover this call.'),
  },
  'not-found': {
    base: base(
      'Page not found',
      'Check the address, or search.',
      OVERVIEW,
      act('search', 'Search'),
    ),
    holder: o(null, 'The link may be old. Your passes are in My passes.', MY_PASSES, BACK),
    staff: o('Screen not found', 'Go back to scanning.', SCANNING, null),
    developer: o('Not found', 'No route or resource matches. Check the path and the id.'),
  },
  'wrong-method': {
    base: REQUEST,
    holder: o(NOT_READ, null, BACK, MY_PASSES),
    staff: o(NOT_READ, SCAN_OR_TYPE, SCAN, ENTER),
    developer: o(
      'Method not allowed',
      'This path does not take that method. The Allow header lists the ones it does.',
    ),
  },
  timeout: {
    base: base('That took too long', 'Check your connection and try again.', RETRY, BACK),
    staff: o('Not checked', 'Hold them and scan again.', SCAN, ENTER),
    developer: o(
      'Request timeout',
      'The request did not finish in time. Retry with the same Idempotency-Key.',
    ),
  },
  conflict: {
    base: base(
      'This changed while you were here',
      'Reload to see the latest, then try again.',
      RELOAD,
      BACK,
    ),
    staff: o('Already changed', 'Someone else just updated this. Scan again.', SCAN, null),
    developer: o(
      'Conflict',
      'The resource changed or the operation is already running. Fetch it again, then retry.',
    ),
  },
  gone: {
    base: base(
      'This is no longer here',
      'It was removed. Start again from Overview.',
      OVERVIEW,
      BACK,
    ),
    holder: o(
      'This link no longer works',
      'It may have been replaced. Your current passes are in My passes.',
      MY_PASSES,
      null,
    ),
    staff: o(
      'No longer valid',
      'Ask for their current pass, or look them up.',
      SCANNING,
      act('lookup', 'Look up'),
    ),
    developer: o('Gone', 'The resource was removed and will not return. Stop requesting it.'),
  },
  'too-large': {
    base: base('That upload is too large', 'Choose a smaller file and try again.', BACK, OVERVIEW),
    holder: o(null, null, BACK, MY_PASSES),
    staff: o(NOT_READ, SCAN_OR_TYPE, SCAN, ENTER),
    developer: o(
      'Payload too large',
      'The body is over the limit for this route. Send less, or split the request.',
    ),
  },
  invalid: {
    base: base(
      'Some details need fixing',
      'Go back, fix the marked fields and send it again.',
      BACK,
      OVERVIEW,
    ),
    holder: o(null, 'Go back and check what you entered.', BACK, MY_PASSES),
    staff: o(NOT_READ, SCAN_OR_TYPE, SCAN, ENTER),
    developer: o(
      'Validation failed',
      'The issues array lists each field and what is wrong with it.',
    ),
  },
  'too-many': {
    base: base('Too many requests', 'Wait a moment, then try again.', RETRY, BACK),
    holder: o('Too many tries', 'Wait a minute, then try again.'),
    staff: o('Too many scans', 'Wait for the countdown, then scan again.', SCAN, null),
    developer: o(
      null,
      'Wait for Retry-After before the next call. The RateLimit headers show what is left.',
      RETRY,
      DOCS,
    ),
  },
  'unavailable-legal': {
    base: base(
      'Not available for legal reasons',
      'Contact support if you think this is a mistake.',
      act('support', 'Contact support'),
      OVERVIEW,
    ),
    holder: o(
      null,
      'Contact {org} if you think this is a mistake.',
      act('support', 'Contact support'),
      MY_PASSES,
    ),
    staff: o('Not available here', 'Get a Greenlight.', SCANNING, null),
    developer: o(
      'Unavailable for legal reasons',
      'This resource is blocked for legal reasons in the caller’s region.',
    ),
  },
  'our-fault': {
    base: base(
      'Something broke on our side',
      'Try again, and send support these details if it repeats.',
      RETRY,
      OVERVIEW,
    ),
    holder: o(null, 'Try again in a moment.', RETRY, MY_PASSES),
    staff: o(
      'PassBook hit an error',
      'Scan again. If it repeats, type the code or get a Greenlight.',
      SCAN,
      ENTER,
    ),
    developer: o(
      'Internal error',
      'PassBook failed to handle the call. Retry with backoff and quote the request id to support.',
    ),
  },
  'not-built': {
    base: base(
      'Not built yet',
      'PassBook cannot do this yet; nothing was changed.',
      BACK,
      OVERVIEW,
    ),
    holder: o('Not available yet', 'Your passes are not affected.', BACK, MY_PASSES),
    staff: o(
      'Not available on this scanner',
      'Type the code or get a Greenlight.',
      SCANNING,
      ENTER,
    ),
    developer: o(
      'Not implemented',
      'The API does not support this operation yet. The changelog lists what ships.',
    ),
  },
  'bad-gateway': {
    base: base('A connection on our side failed', 'This page retries by itself.', NOW, STATUS),
    holder: o(
      'Something on our side is not answering',
      'This page tries again by itself.',
      NOW,
      MY_PASSES,
    ),
    staff: o(
      'PassBook is not answering',
      'Hold them and scan again, or get a Greenlight.',
      NOW,
      null,
    ),
    developer: o(
      'Bad gateway',
      'An upstream service failed. Retry with backoff; check the status page.',
      NOW,
      STATUS,
    ),
  },
  'back-soon': {
    base: base('PassBook is unavailable right now', 'This page retries by itself.', NOW, STATUS),
    holder: o('Back shortly', 'Passes already in your wallet still work.', NOW, null),
    staff: o(
      'PassBook is not answering',
      'Hold them and scan again, or get a Greenlight.',
      NOW,
      null,
    ),
    developer: o(
      'Service unavailable',
      'Retry after the Retry-After interval; the status page has details.',
      NOW,
      STATUS,
    ),
  },
  'gateway-timeout': {
    base: base('PassBook took too long to answer', 'This page retries by itself.', NOW, STATUS),
    holder: o('This is taking too long', 'It tries again by itself.', NOW, null),
    staff: o(
      'PassBook is not answering',
      'Hold them and scan again, or get a Greenlight.',
      NOW,
      null,
    ),
    developer: o(
      'Gateway timeout',
      'An upstream service did not answer in time. Retry; writes with the same Idempotency-Key are safe.',
      NOW,
      STATUS,
    ),
  },
  offline: {
    base: base('You are offline', 'It loads again when you are back online.', NOW, null),
    holder: o(null, 'Passes in your wallet still work.'),
    staff: o('Offline', 'Not checked. Hold them and scan again.', SCAN, null),
    developer: o('No connection', 'The request never left this device.', NOW, null),
  },
  maintenance: {
    base: base('Planned maintenance', 'This page reloads when PassBook is back.', NOW, STATUS),
    holder: o('Down for maintenance', 'Passes in your wallet still work.', NOW, null),
    staff: o('Down for maintenance', 'Hold them, or get a Greenlight to let them in.', NOW, null),
    developer: o('Maintenance', 'The API returns 503 with Retry-After.', NOW, STATUS),
  },
  'session-expired': {
    base: base(
      'Your session ended',
      'Sign in again to pick up where you were.',
      act('sign-in', 'Sign in again'),
      null,
    ),
    staff: o('Signed out', 'BadgeIn or enter your PIN.', SIGN_IN),
    developer: o('Session ended', 'Sign in again; API keys are not affected.'),
  },
  'old-browser': {
    base: base(
      'This browser is too old',
      'Update it, or open PassBook in a current browser.',
      RELOAD,
      null,
    ),
    staff: o(
      'This device needs an update',
      'Update the browser or the PassBook app, or use another scanner.',
    ),
    developer: o('Unsupported browser', 'The docs need a current browser.'),
  },
  'stale-app': {
    base: base('PassBook was updated', 'Reload to get the current version.', RELOAD, null),
    staff: o('Scanner was updated', 'Reload, then scan again.'),
  },
  unknown: {
    base: base(
      'Something went wrong',
      'Try again, and send support these details if it repeats.',
      RETRY,
      OVERVIEW,
    ),
    holder: o(null, 'Try again in a moment.', RETRY, MY_PASSES),
    staff: o(null, SCAN_OR_TYPE, SCAN, ENTER),
    developer: o('Error', 'An unexpected status. The body carries the code and request id.'),
  },
};
