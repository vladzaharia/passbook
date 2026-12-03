import type { ValidationIssue } from '@/passkit/types.ts';
import { readAccess } from '@/shared/designer-ops/access-model.ts';
import { bindingsOf, toOf } from '@/shared/designer-ops/bindings.ts';
import {
  type DesignDoc,
  fieldsOf,
  type GroupId,
  groupsFor,
  keyOf,
  type Selection,
  styleOf,
} from '@/shared/designer-ops/doc.ts';
import { readActions } from '@/shared/designer-ops/scan-actions-model.ts';
import { planIndexOf } from './access/plan-path.ts';
import { actionIndexOf } from './scan/actions/action-path.ts';
import { scanDisplayOf } from './scan/display-of.ts';
import { scanIssueTarget } from './scan/scan-issue-target.ts';
import { walletsIssueTarget } from './wallets/issue-target.ts';

const COLORS = /^(backgroundColor|foregroundColor|labelColor|stripColor|footerBackgroundColor)\b/;
const RELEVANCE = /^(locations|beacons|relevantDates?|expirationDate|maxDistance)\b/;
const STYLE =
  /^(posterGeneric|logoText|eventLogoText|description|organizationName|preferredStyleSchemes|useAutomaticColors|\w+\.transitType)\b/;

/** Keys PassBook fills in when it issues a pass; an author cannot fix them here. */
export const platformManaged = (issue: ValidationIssue): boolean =>
  /^(webServiceURL|authenticationToken|passTypeIdentifier|teamIdentifier|serialNumber)\b/.test(
    issue.path ?? '',
  );

/** The id of the block a `paper.blocks.regions.<region>.blocks.<n>` path points at. */
function blockAt(doc: DesignDoc, path: string): string | undefined {
  const at = /^paper\.blocks\.regions\.(\w+)\.blocks\.(\d+)/.exec(path);
  const paper = doc.manifest.paper as {
    blocks?: { regions?: Record<string, { blocks?: { id?: string }[] }> };
  };
  return at ? paper?.blocks?.regions?.[at[1] as string]?.blocks?.[Number(at[2])]?.id : undefined;
}

const PRINT_OPTIONS =
  /^paper\.(ink|punch|add|logo|kind|barcode|sheet|fields|terms|bring|holder|buddy|fold)\b/;

/** The row or disclosure of the print outline an issue about the design, a fixed slot or its settings is about. */
function printTarget(issue: ValidationIssue, path: string): Selection | null {
  const slot = /^paper\.custom\.slots\.([\w-]+)/.exec(path)?.[1];
  const key =
    slot !== undefined
      ? `fixed:${slot}`
      : /^paper\.custom\.options\b/.test(path)
        ? 'options'
        : /^paper\.custom\b/.test(path)
          ? 'fixed'
          : /^paper\.palette\b/.test(path) || /^PAPER_(COLOR|CONTRAST)/.test(issue.code)
            ? 'colours'
            : /^paper\.art\b/.test(path) ||
                issue.code.startsWith('PAPER_ART') ||
                /^print-[\w-]+\.png$/.test(path)
              ? 'images'
              : PRINT_OPTIONS.test(path)
                ? 'options'
                : /^paper(\.|$)/.test(path)
                  ? 'design'
                  : null;
  return key ? { section: 'print-design', key } : null;
}

/** The part of the designer an issue is about, from its path; null when it has no home. */
export function issueTarget(issue: ValidationIssue, doc: DesignDoc): Selection | null {
  const path = issue.path ?? '';
  if (issue.code.startsWith('STAMPS') || /^stamps(?:\/|$)/.test(path)) return { section: 'stamps' };
  if (/^scan\.display\b/.test(path)) {
    const display = scanDisplayOf(doc);
    return { section: 'scan-display', key: display ? scanIssueTarget(display, path) : 'header' };
  }
  if (/^scan\.(actions|window|flags)\b/.test(path)) {
    const at = actionIndexOf(path);
    const id = at === null ? undefined : readActions(doc)[at]?.id;
    const part = /^scan\.(window|flags)\b/.exec(path)?.[1];
    return { section: 'scan-actions', ...(id ? { key: id } : part ? { key: part } : {}) };
  }
  if (/^scan\.access\b/.test(path) || issue.code.startsWith('ACCESS_')) {
    const at = planIndexOf(path);
    const plan = at === null ? undefined : readAccess(doc)?.plans[at];
    return { section: 'access', ...(plan ? { key: plan.id } : {}) };
  }
  const wallet = walletsIssueTarget(issue);
  if (wallet) return wallet;
  if (/^paper\.blocks\b/.test(path) || issue.code.startsWith('PAPER_BLOCK')) {
    const id = typeof issue.params?.name === 'string' ? issue.params.name : blockAt(doc, path);
    return { section: 'print-blocks', ...(id ? { key: id } : {}) };
  }
  const print = printTarget(issue, path);
  if (print) return print;
  if (issue.code === 'MISSING_ICON') return { section: 'images', key: 'icon' };
  const png = /^(?:[\w-]+\.lproj\/)?([A-Za-z]+)(?:@[23]x)?\.png$/.exec(path);
  if (png) return { section: 'images', key: png[1] };
  const field = /^\w+\.(\w+Fields)\[(\d+)\]/.exec(path);
  if (field) {
    const group = field[1] as GroupId;
    if (!groupsFor(styleOf(doc.passJson, doc.target)).includes(group)) return null;
    const key = keyOf(fieldsOf(doc.passJson, group, doc.target)[Number(field[2])] ?? {});
    return { section: group, ...(key ? { key } : {}) };
  }
  if (/^barcodes?\b/.test(path)) return { section: 'barcode' };
  if (RELEVANCE.test(path)) return { section: 'relevance' };
  if (COLORS.test(path)) return { section: 'colors' };
  if (STYLE.test(path)) return { section: 'style' };
  const input = /^(?:inputs\/properties|sample)[/.]([A-Za-z_]\w*)/.exec(path);
  if (input) return { section: 'inputs', key: input[1] };
  if (/^(inputs|sample|display|requires)\b/.test(path)) return { section: 'inputs' };
  const binding = /^bindings\/(\d+)/.exec(path);
  if (binding) {
    const to = toOf(bindingsOf(doc.manifest)[Number(binding[1])] ?? {});
    if ('barcode' in to) return { section: 'barcode' };
    const key = typeof to.field === 'string' ? to.field : undefined;
    const group = key
      ? groupsFor(styleOf(doc.passJson, doc.target)).find((g) =>
          fieldsOf(doc.passJson, g, doc.target).some((f) => keyOf(f) === key),
        )
      : undefined;
    return group ? { section: group, key } : { section: 'inputs' };
  }
  if (path === 'name' || path === 'description') return { section: 'template' };
  if (issue.code === 'BACK_CONTACT') return { section: 'backFields' };
  return null;
}
