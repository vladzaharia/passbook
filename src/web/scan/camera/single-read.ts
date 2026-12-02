/**
 * Code 128 single-read mode. Off until the owner's lab gate (1,000 reads on 3 devices, 0 wrong
 * values). When on, one read submits and an "unknown code" answer waits for a confirming read.
 */
export const CODE128_SINGLE_READ = false;

/** How long a held "unknown code" waits for a confirming read before it shows. */
export const UNKNOWN_CONFIRM_WINDOW = 600;
