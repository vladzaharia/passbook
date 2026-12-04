/** "Jane Q Smith" -> "J. Q.": the first letter of at most two words, six characters at most. */
export function initialsOf(name: string): string {
  return Array.from(name.trim().split(/\s+/).filter(Boolean).slice(0, 2))
    .map((word) => `${Array.from(word)[0]?.toUpperCase() ?? ''}.`)
    .join(' ')
    .slice(0, 6);
}
