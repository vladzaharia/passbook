/** The kiosk's one camera preview element; it lives for the stage's life. */
export function makeVideo(): HTMLVideoElement {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.className = 'kiosk-finder-video';
  v.setAttribute('aria-hidden', 'true');
  return v;
}
