/** The usage meter an event pass's attendees count on (C11): one meter per event pass, in `usage_daily`. */
export const EVENT_ATTENDEES_PREFIX = 'event_attendees:';

export const eventAttendeesMeter = (eventPassId: string): string =>
  `${EVENT_ATTENDEES_PREFIX}${eventPassId}`;

/** The usage meter the emails sent for an event pass's attendees count on, outside the plan's `emails`. */
export const EVENT_EMAILS_PREFIX = 'event_emails:';

export const eventEmailsMeter = (eventPassId: string): string =>
  `${EVENT_EMAILS_PREFIX}${eventPassId}`;
