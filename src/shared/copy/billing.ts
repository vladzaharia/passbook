/** The one definition of an event pass: every surface that names it shows these words (pricing, add-on picker, wizard, statements, emails, docs). */
export const EVENT_PASS_DEFINITION =
  'Event pass: a one-time boost for a single event. It adds attendees, scanners, door staff and emails on top of your plan, for up to 10 door days (the days your doors are open for it), then ends on its own.';

/** Where space allows, beside the definition. */
export const EVENT_PASS_STEPS = [
  'Pick a size by expected attendees.',
  'Choose its templates and door days.',
  'Pay once. Extra attendees past the size are billed per 100.',
] as const;
