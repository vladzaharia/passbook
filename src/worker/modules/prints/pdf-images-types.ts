/** A PNG a sheet draws, with an id that names its content (an etag). */
export interface ImageSource {
  id: string;
  bytes: Uint8Array;
}

/** Distinct images one PDF embeds: each costs a decode, and a bulk of 50 must stay inside the CPU budget. */
export const MAX_DISTINCT_IMAGES = 12;
