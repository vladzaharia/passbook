/** The brand a bundle presents: its members' shared brand, or the organization when they disagree (Move passes can split them). */
export function bundleBrandId(members: readonly { brandId: string | null }[]): string | null {
  const first = members[0]?.brandId ?? null;
  return members.every((m) => (m.brandId ?? null) === first) ? first : null;
}
