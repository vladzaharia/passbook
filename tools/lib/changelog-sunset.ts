import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { laDate, type Versions } from './changelog.ts';

/** Files under `dir` whose source calls the version gate with `date` (`atLeast(c, '<date>')`). */
export function gateFiles(root: string, date: string, dir = 'src/worker'): string[] {
  const call = new RegExp(`atLeast\\([^)]*['"]${date}['"]`);
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (
        /\.ts$/.test(e.name) &&
        !/\.test\.ts$/.test(e.name) &&
        call.test(readFileSync(p, 'utf8'))
      )
        out.push(relative(root, p));
    }
  };
  walk(join(root, dir));
  return out.sort();
}

/** One line per version whose sunset has passed (end of that day in America/Los_Angeles). */
export function sunsetWarnings(
  versions: Versions,
  now: Date,
  filesFor: (date: string) => string[],
): string[] {
  const today = laDate(now);
  return versions.versions
    .filter((v) => v.sunset && v.sunset < today)
    .map((v) => {
      const files = filesFor(v.date);
      return `sunset passed on ${v.sunset}: delete the pre-${v.date} branch${files.length ? ` in ${files.join(', ')}` : ''}`;
    });
}
