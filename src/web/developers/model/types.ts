import type { RunOp } from '../../workbench/console/types.ts';

/** The slice of OpenAPI the portal reads, and the view models it builds. Build-time only. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Dict = Record<string, unknown>;

export const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
export type Method = (typeof METHODS)[number];

export interface SdkName {
  resource: string;
  method: string;
  sdk?: boolean;
  reason?: string;
}

export interface RawOp {
  operationId: string;
  summary?: string;
  description?: string;
  parameters?: Dict[];
  requestBody?: Dict;
  responses?: Record<string, Dict>;
  security?: Record<string, string[]>[];
  deprecated?: boolean;
  'x-sdk'?: SdkName;
  'x-workbench'?: 'test';
  'x-codes'?: unknown;
  /** Set on a `platform` route: a Platform key's scope, not an org key's. */
  'x-platform-scope'?: string;
}

export interface RawDoc {
  info: { title: string; version: string };
  servers?: { url: string }[];
  paths: Record<string, Record<string, RawOp>>;
  webhooks?: Record<string, Record<string, Dict>>;
  components: { schemas: Record<string, Dict>; parameters?: Record<string, Dict> };
}

/** docs/api/reference/*.json: per operation id, merged over the document where it is silent. */
export interface ReferenceEntry {
  description?: string;
  request?: Json;
  response?: Json;
  /** What the code samples send where the contract's example does not run as written. */
  snippet?: { request?: Json; query?: Record<string, Json>; headers?: Record<string, string> };
}

/** A hand-written snippet from docs/developers/snippets/guides, shown under the operations it uses. */
export interface Example {
  id: string;
  title: string;
  guide: string;
  ops: string[];
  ts: string;
  curl: string | undefined;
}

export interface Field {
  name: string;
  /** Where it goes: a path, query or header parameter, or the body. */
  where: 'path' | 'query' | 'header' | 'body';
  type: string;
  required: boolean;
  deprecated: boolean;
  description: string;
  children: Field[];
}

export interface ErrorRow {
  code: string;
  status: number | null;
  /** "409 or 503" where the code's raise sites tie; shown instead of `status`. */
  statusText?: string | undefined;
  fix: string;
}

export interface OpView {
  /** The anchor: the x-sdk method, prefixed with the sub-resource when there is one. */
  anchor: string;
  operationId: string;
  method: Method;
  path: string;
  title: string;
  idempotent: boolean;
  description: string;
  scopes: string[];
  /** `pb.passes.create`. */
  sdkCall: string;
  fields: Field[];
  /** The request body example, when the operation has one. */
  requestExample: Json | undefined;
  returns: { status: string; schema: string | null; example: Json | undefined } | null;
  errors: ErrorRow[];
  deprecated: boolean;
  /** The sub-resource heading this op sits under (`versions` for `passes.versions`). */
  sub: string | null;
  changedIn: ChangedIn | null;
  /** The SDK walks pages for it: a GET whose response holds `items` and `nextCursor`. */
  paged: boolean;
  /** The body is an upload, not JSON (`passes.assets.upload`). */
  binary: boolean;
  /** The SDK hands back the `Response`: a GET with no JSON body. */
  download: boolean;
  /** A write that answers with no JSON body: the SDK returns nothing. */
  noContent: boolean;
  /** The Python and Go SDKs return a page iterator for it (`paged` is the subset whose example shows pages). */
  cursorList: boolean;
  /** Guide snippets that call this operation. */
  examples: Example[];
  /** What the code samples send: the body, the query the call needs and any extra headers. */
  sample: { body: Json | undefined; query: Record<string, Json>; headers: Record<string, string> };
  /** What the console island needs to run it. */
  run: RunOp;
}

export interface ConsoleOp {
  method: Method;
  path: string;
  title: string;
}

export interface ResourcePage {
  key: string;
  slug: string;
  label: string;
  group: string;
  ops: OpView[];
  consoleOnly: ConsoleOp[];
}

export interface ProtocolOp {
  method: Method;
  path: string;
  title: string;
  reason: string;
}

export interface WebhookEvent {
  type: string;
  summary: string;
}

export type ChangeKind = 'Added' | 'Changed' | 'Fixed' | 'Removed';

/** A line from docs/api/changelog/<date>.json. */
export interface RawChangeFile {
  date: string;
  entries: {
    kind: ChangeKind;
    text: string;
    ops?: string[];
    breaking?: boolean;
    version?: string;
    notice?: string;
  }[];
  breaking?: BreakingNotice[];
}

/** One breaking change described once (mirrors tools/lib/changelog-notices.ts). */
export interface BreakingNotice {
  id: string;
  title: string;
  reach: 'opt-in' | 'everyone';
  version?: string;
  reason?: 'safety-fix' | 'pre-ga' | 'console-only' | 'sunset';
  affects: string;
  before: string;
  after: string;
  action: string[];
}

/** One machine change with its note, from a fragment docs/api/changelog/<date>-<slug>.json. */
export interface RawFragmentChange {
  class: 'additive' | 'notable' | 'breaking';
  operationId: string;
  change: string;
  note: string;
  notice?: string;
}
export interface RawFragment {
  date: string;
  changes: RawFragmentChange[];
  breaking?: BreakingNotice[];
}

export interface ChangeEntry {
  date: string;
  kind: ChangeKind;
  text: string;
  /** The operationIds it touches. */
  ops: string[];
  /** The resource it belongs to, or `General` when it spans several or none. */
  area: string;
  breaking: boolean;
  /** The `PassBook-Version` that carries it. */
  version: string | null;
  /** The id of the breaking notice that describes it. */
  notice: string | null;
}

/** A breaking notice with the day it shipped and what it touches. */
export type SiteNotice = BreakingNotice & {
  date: string;
  ops: string[];
  areas: string[];
  /** `METHOD /path` for each of `ops` the document knows. */
  opLabels: Record<string, string>;
};

/** docs/api/versions.json. */
export interface ApiVersion {
  date: string;
  summary: string;
  migration: string;
  /** `YYYY-MM-DD`: the day the behaviour from before this version ends. Set on every version. */
  sunset?: string;
}

/** What last changed an operation: its page shows "Changed in <date>". */
export interface ChangedIn {
  date: string;
  kind: ChangeKind;
  breaking: boolean;
}

export interface ErrorEntry {
  code: string;
  status: number | null;
  statusText?: string | undefined;
  title: string;
  when: string;
  fix: string;
  retryable: boolean | null;
  /** The operations that list the code, as `[page slug, anchor, title]`. */
  usedBy: { slug: string; anchor: string; title: string }[];
}

export interface Group {
  label: string;
  pages: ResourcePage[];
}

export interface Site {
  baseUrl: string;
  version: string;
  groups: Group[];
  pages: ResourcePage[];
  protocols: ProtocolOp[];
  webhookEvents: WebhookEvent[];
  changelog: ChangeEntry[];
  /** Breaking notices, newest first. */
  breaking: SiteNotice[];
  /** Dated `PassBook-Version`s, newest first. */
  versions: ApiVersion[];
  errors: ErrorEntry[];
  opCount: number;
}

/** A file the portal build writes under the asset directory. */
export interface OutFile {
  /** Under the asset directory, with a leading slash. */
  file: string;
  body: string;
  /** The path a visitor opens; pages only. */
  url?: string;
}
