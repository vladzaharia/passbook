/** The files that tie the native staff apps to this host (design §5). The paths are exactly the two the app opens. */

/** The Android package of the staff app. */
export const ANDROID_PACKAGE = 'im.plrs.passbook.reader';

/** An iOS app id: team id, a dot, the bundle id. */
export const IOS_APP_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/;
/** A SHA-256 certificate fingerprint as `keytool` prints it: 32 uppercase hex pairs, colon separated. */
export const ANDROID_FINGERPRINT = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;

const list = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

/** Null while no app id is configured, or when any entry is malformed: nothing is served rather than a wrong file. */
export function appleAssociation(appIds: string | undefined): object | null {
  const ids = list(appIds);
  if (ids.length === 0 || !ids.every((id) => IOS_APP_ID.test(id))) return null;
  return {
    applinks: {
      details: [{ appIDs: ids, components: [{ '/': '/scan' }, { '/': '/auth/native/return' }] }],
    },
    webcredentials: { apps: ids },
  };
}

/** Null while no fingerprint is configured, or when any entry is malformed. */
export function androidAssetLinks(fingerprints: string | undefined): object | null {
  const prints = list(fingerprints);
  if (prints.length === 0 || !prints.every((print) => ANDROID_FINGERPRINT.test(print))) return null;
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: prints,
      },
    },
  ];
}
