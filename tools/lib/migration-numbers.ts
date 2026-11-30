export interface MigrationNumberProblems {
  duplicates: { number: string; files: string[] }[];
  malformed: string[];
}

export function migrationNumberProblems(names: string[]): MigrationNumberProblems {
  const byNumber = new Map<string, string[]>();
  const malformed: string[] = [];
  for (const name of names) {
    const match = /^(\d{4})_/.exec(name);
    const number = match?.[1];
    if (number === undefined) {
      malformed.push(name);
      continue;
    }
    byNumber.set(number, [...(byNumber.get(number) ?? []), name]);
  }
  const duplicates = [...byNumber]
    .filter(([, files]) => files.length > 1)
    .map(([number, files]) => ({ number, files }));
  return { duplicates, malformed };
}
