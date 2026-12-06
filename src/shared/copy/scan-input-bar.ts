/** Words for the scanner's input bar and the camera-off stage. */
export const SCAN_BAR_COPY = {
  group: 'Input',
  camera: { on: 'Camera, on', off: 'Camera, off', unavailable: 'Camera, unavailable' },
  nfc: {
    read: 'Read NFC tag',
    write: 'Writing NFC tag',
    on: 'NFC reader, on',
    off: 'NFC reader, off',
  },
  type: 'Search or type a code',
  reader: 'Reader, ready',
  toast: { on: 'NFC on', off: 'NFC off', none: 'No tag read. Tap NFC to try again.' },
  stage: {
    off: { title: 'Camera off', action: 'Camera on' },
    denied: { title: 'Camera blocked', action: 'Allow camera' },
    busy: { title: 'Another app is using the camera', action: 'Retry' },
    none: { title: 'Scan with the reader' },
    write: { title: 'Writing a tag' },
    starting: 'Opening camera…',
    live: {
      reader: 'Reader',
      nfc: 'NFC',
      nfcTap: 'NFC (tap to read)',
      nfcWrite: 'NFC (hold the tag to write)',
      type: 'Type',
    },
  },
} as const;
