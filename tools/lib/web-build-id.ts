import { createHash } from 'node:crypto';

/** The parts of a rollup output chunk or asset that tell what it pulls in. */
export interface BundleFile {
  imports?: readonly string[];
  dynamicImports?: readonly string[];
  viteMetadata?: { importedCss: ReadonlySet<string>; importedAssets: ReadonlySet<string> };
}

/** Every file the entry chunk reaches: static and dynamic imports, their CSS and assets. */
export function reachableFiles(bundle: Record<string, BundleFile>, entry: string): string[] {
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const file = bundle[name];
    if (!file) return;
    for (const n of [...(file.imports ?? []), ...(file.dynamicImports ?? [])]) visit(n);
    for (const n of [
      ...(file.viteMetadata?.importedCss ?? []),
      ...(file.viteMetadata?.importedAssets ?? []),
    ]) {
      seen.add(n);
    }
  };
  visit(entry);
  return [...seen];
}

/**
 * The id of a web build: a short hash of the file names the SPA entry reaches. Chunk and asset names
 * carry a content hash, so the same build has the same id on every Worker deploy, any changed file
 * the app runs changes it, and a deploy that only touches the scanner or marketing entries does not.
 */
export function webBuildId(bundle: Record<string, BundleFile>, entry: string): string {
  const names = reachableFiles(bundle, entry)
    .filter((n) => !n.endsWith('.html'))
    .sort();
  return createHash('sha256').update(names.join('\n')).digest('hex').slice(0, 12);
}
