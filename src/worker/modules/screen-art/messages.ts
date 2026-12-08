/** Refusal text of the upload pipeline; moves to `shared/copy/screen-art.ts` with SA1. */
export const POSTER_MESSAGES = {
  IMAGE_FORMAT: 'Use a JPEG, PNG or WebP image.',
  IMAGE_INVALID: 'The image could not be read. Try another file.',
  IMAGE_ANIMATED: 'Use a still image, not an animation.',
  IMAGE_SIZE: 'The image must be at least 1280 x 720 px and at most 8192 px a side.',
  IMAGE_ASPECT: 'The image is too narrow or too wide. Use a ratio between 1:2.4 and 2.4:1.',
  IMAGE_BYTES: 'The image is too large. Use a smaller file.',
  SCREEN_ART_UNAVAILABLE: 'Uploads are unavailable. Try again later.',
  SCREEN_ART_QUOTA: 'The poster limit is reached. Delete one to add another.',
  SCREEN_ART_BLOCKED: 'This image cannot be used.',
  SCREEN_ART_LIVE_ONLY: 'Screen art is managed in Live mode.',
  LENGTH_REQUIRED: 'Send the image with a Content-Length header.',
  SCREEN_ART_UNKNOWN: 'An image used here is not in your screen art.',
} as const;
