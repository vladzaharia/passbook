/** The person's own last camera choice on this device. It comes before the staff default and the scanner's. */
const KEY = 'passbook-scan-camera';

/** One choice per device (scanner) and per staff member; a missing staff is the device itself. */
export const cameraKey = (
  scannerId: string | null | undefined,
  staffId: string | null | undefined,
) => `${KEY}.${scannerId ?? 'admin'}.${staffId ?? 'device'}`;

export type CameraChoiceOf = 'on' | 'off';

function store(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function ownCamera(key: string): CameraChoiceOf | null {
  try {
    const v = store()?.getItem(key);
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

export function setOwnCamera(key: string, choice: CameraChoiceOf): void {
  try {
    store()?.setItem(key, choice);
  } catch {
    // Unsaved: the choice holds until the page closes.
  }
}
