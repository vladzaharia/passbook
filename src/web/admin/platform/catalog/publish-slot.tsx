/**
 * Where Publish goes in the header (the publish API is not on main yet). `blocked` is true while the
 * stored draft has an error, which stops a publish; warnings do not.
 */
export function PublishSlot(_props: { version: number; blocked: boolean }) {
  return null;
}
