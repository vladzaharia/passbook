/**
 * The keyless native frames a `read` session may send before any hold (G-8, `blank-keying.md` §0), exact bytes only:
 * GetVersion `90 60 00 00 00`, its continuation `90 AF 00 00 00` and Read_Sig `90 3C 00 00 01 00 00` (address 00).
 * The continuation is allowed only while the last answer was `91AF` to `90 60` or `90 AF` (`versionPending`).
 * `90 71` is never allowed under `read`.
 */
const GET_VERSION = '9060000000';
const GET_VERSION_MORE = '90AF000000';
const READ_SIG = '903C0000010000';

export const keylessReadOk = (hex: string, versionPending: boolean): boolean => {
  const h = hex.toUpperCase();
  return h === GET_VERSION || h === READ_SIG || (h === GET_VERSION_MORE && versionPending);
};
