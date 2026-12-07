/** The person's own last camera choice on this device. It comes before the staff default and the scanner's. */
const KEY = 'passbook-scan-camera';

export type CameraChoiceOf = 'on' | 'off';

function store(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function ownCamera(): CameraChoiceOf | null {
  try {
    const v = store()?.getItem(KEY);
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

export function setOwnCamera(choice: CameraChoiceOf): void {
  try {
    store()?.setItem(KEY, choice);
  } catch {
    // Unsaved: the choice holds until the page closes.
  }
}
