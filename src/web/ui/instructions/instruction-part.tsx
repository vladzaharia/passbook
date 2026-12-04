import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { CodeBlock } from '../code-block.tsx';
import { SecretValue } from '../reveal-panel.tsx';
import { CopyRow } from '../webhook-setup/copy-row.tsx';
import { groupParts, SetupPartView } from '../webhook-setup/setup-part.tsx';
import type { SetupPart, SetupTopic, SetupValues } from '../webhook-setup/types.ts';

const LANG_LABEL = { sh: 'Shell', curl: 'curl', ts: 'TypeScript', py: 'Python', go: 'Go' } as const;

export type InstructionPart =
  | SetupPart
  | { t: 'copy'; label: string; value: string; secret?: boolean; copyLabel?: string }
  | { t: 'command'; label: string; code: string; lang?: 'sh' | 'curl' | 'ts' | 'py' | 'go' }
  | { t: 'link'; label: string; href: string }
  | { t: 'node'; node: ReactNode };

type Own = Exclude<InstructionPart, SetupPart>;
const OWN = new Set(['copy', 'command', 'link', 'node']);
const isOwn = (part: InstructionPart): part is Own => OWN.has(part.t);

function OwnPart({ part }: { part: Own }): ReactNode {
  switch (part.t) {
    case 'copy':
      return part.secret ? (
        <SecretValue label={part.label} value={part.value} copyLabel={part.copyLabel} />
      ) : (
        <CopyRow label={part.label} value={part.value} />
      );
    case 'command':
      return (
        <CodeBlock
          code={part.code}
          label={part.label || (part.lang ? `${LANG_LABEL[part.lang]} code` : 'Command')}
          maxHeight="max-h-56"
          wrap
        />
      );
    case 'link':
      return (
        <a
          href={part.href}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-8 w-fit items-center gap-1 rounded-sm text-sm font-medium text-accent-fg underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11"
        >
          {part.label} <ExternalLink aria-hidden className="size-3.5" />
          <span className="sr-only"> (new tab)</span>
        </a>
      );
    case 'node':
      return <div className="min-w-0">{part.node}</div>;
  }
}

/** A step's parts in order: the guide's own parts, plus copy rows, commands, links and any node. */
export function InstructionParts({
  parts,
  values = {},
  topics = [],
}: {
  parts: readonly InstructionPart[];
  values?: SetupValues | undefined;
  topics?: readonly SetupTopic[] | undefined;
}) {
  // Runs of guide parts keep their field grids; the kit's own parts sit between them.
  const out: ReactNode[] = [];
  let run: SetupPart[] = [];
  const flush = () => {
    for (const part of groupParts(run))
      out.push(<SetupPartView key={out.length} part={part} values={values} topics={topics} />);
    run = [];
  };
  for (const part of parts) {
    if (isOwn(part)) {
      flush();
      out.push(<OwnPart key={out.length} part={part} />);
    } else run.push(part);
  }
  flush();
  return <>{out}</>;
}
