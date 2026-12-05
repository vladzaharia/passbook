/** The badge half of a staff binding, cleared wherever the binding is (see `0472`). */
export const CLEAR_BADGE_BINDING = {
  staff_via: null,
  staff_factor: null,
  staff_pin_kind: null,
  staff_badge_id: null,
  staff_badge_credential_generation: null,
  staff_badge_lifecycle_generation: null,
  staff_level: null,
  staff_step_level: null,
  staff_step_seen_at: null,
} as const;

/**
 * Every `scanners` column a staff unbind nulls: the whole binding, the badge half and the step-up. The
 * `staff_ended_*` stamps are not here: an unbind sets them, they are not cleared. A new `staff_*`
 * column fails `staff-binding-clear.test.ts` until it is listed here or named as an exception there.
 */
export const CLEAR_STAFF_BINDING = {
  staff_id: null,
  staff_since: null,
  staff_seen_at: null,
  staff_confirmed_at: null,
  staff_until: null,
  staff_auth_epoch: 0,
  ...CLEAR_BADGE_BINDING,
} as const;
