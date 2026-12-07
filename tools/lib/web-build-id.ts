import { createHash } from 'node:crypto';

/**
 * The id of a web build: a short hash of its emitted file names. Chunk and asset names carry a
 * content hash, so the same build has the same id on every Worker deploy and any changed file
 * changes it. HTML entries are left out: their names never change and they hold the id itself.
 */
export function webBuildId(fileNames: readonly string[]): string {
  const names = fileNames.filter((n) => !n.endsWith('.html')).sort();
  return createHash('sha256').update(names.join('\n')).digest('hex').slice(0, 12);
}
