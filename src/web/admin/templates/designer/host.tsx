import {
  type AnchorHTMLAttributes,
  type ComponentType,
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useMemo,
} from 'react';
import type { z } from 'zod';
import type { Mode } from '@/shared/contracts/common.ts';
import type { PassDetailDto, PassListSchema } from '@/shared/contracts/passes.ts';
import type { PrintDesignPreview } from '@/shared/contracts/print-designs.ts';
import type { ReleaseResult } from '@/shared/contracts/template-release-flow.ts';
import type { PreviewSource } from '../../../channel-previews/types.ts';
import { ApiError } from '../../../lib/errors.ts';
import { type ToolApi, ToolScopeProvider } from '../../../lib/tool-api.tsx';
import type { Crumb } from '../../../ui/index.ts';
import type { Template } from '../versions.ts';
import type { CreateDesign } from './create-flow.ts';

/**
 * The one pass designer runs in three hosts: admin (today's page), the Workbench (an org's Test,
 * on the Workbench token) and anonymous (blueprints signed out). The core reaches its host only
 * through this contract; `boundary.test.ts` keeps admin scope, the router and the session client
 * out of everything but `admin/**`, and `hosts.test.tsx` proves it at runtime.
 */
export type DesignerHostKind = 'admin' | 'workbench' | 'anonymous' | 'standalone';

/** Places the designer links to. Each host decides where they live. */
export type DesignerPlace =
  /** The template's own page: the way back from a phone. */
  | { to: 'template'; templateId: string }
  /** Where the template's wallet channels and brand change. */
  | { to: 'channels'; templateId: string }
  /** Where scanning zones are made. */
  | { to: 'zones' };

/** An anchor's props, so a link can sit inside `Button asChild`. */
export type DesignerLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  place: DesignerPlace;
  ref?: Ref<HTMLAnchorElement>;
};

export interface DesignerAllows {
  /** Change the design. Without it the core is read only: no edits, drafts or leave guard. */
  edit: boolean;
  /** Save version and Create template. */
  save: boolean;
  /** The release step can reach Live (admin with `templates:publish`). */
  publishLive: boolean;
}

/** The header's next release step and the dialogs it opens. */
export interface ReleaseStep {
  action: ReactNode;
  dialog: ReactNode;
}

export interface IssueTestInput {
  templateId: string;
  input: Record<string, unknown>;
  holderEmail?: string | undefined;
}

/**
 * What a host adds around the core, each rendered inside the designer (so it reads `useDesigner`).
 * Admin has none and renders exactly as before; the Workbench fills them (Data panel, Code,
 * Try on my phone, the phone layout, the wallet-note peek).
 */
export interface DesignerExtras {
  /** The structure column: the host's tabs around the section editor. */
  Panel: ComponentType<{ structure: ReactNode }>;
  /** Under the stage: the code that makes the pass. */
  Code: ComponentType;
  /** The head, in place of the page header: the template, then the actions the core offers. */
  Head: ComponentType<{ name: string; actions: ReactNode; modes?: ReactNode }>;
  /** Phone width: replaces the "preview only" notice. */
  Phone: ComponentType<{ preview: ReactNode; issues: ReactNode }>;
  /** Phone width: the bar fixed to the bottom, with the save the core runs. */
  PhoneBar: ComponentType<{ dirty: boolean; saving: boolean; onSave: () => void }>;
  /** At the stage's corner; sees what each wallet drops. */
  Peek: ComponentType<{ source: PreviewSource | null }>;
}

export type PassHit = z.infer<typeof PassListSchema>['items'][number];

export interface DesignerHost {
  kind: DesignerHostKind;
  orgId: string | undefined;
  /** Shown beside the logo on the card, as an issued pass shows it. */
  orgName: string | undefined;
  canApproveProfilePolicies?: boolean;
  /** Every call is in this mode. The Workbench and anonymous hosts are Test. */
  mode: Mode;
  api: ToolApi;
  /** Bytes of a file the core shows (template assets, branding); it renders object URLs. */
  loadAsset: (path: string, signal?: AbortSignal) => Promise<Blob>;
  /** Passes of the host's org, in its mode, for the Real pass preview. */
  searchPasses: (q: string, signal?: AbortSignal) => Promise<readonly PassHit[]>;
  allows: DesignerAllows;
  /** Null when places lead nowhere (signed out): they show as text. */
  Link: ComponentType<DesignerLinkProps> | null;
  crumbs: (at: { templateId: string; name: string; create: CreateDesign | undefined }) => Crumb[];
  /**
   * The header's release step. A hook: a host keeps one implementation for its whole life, so the
   * call order never changes.
   */
  useReleaseStep: (templateId: string, template: Template | undefined) => ReleaseStep | null;
  /** Release a saved version, Test only (the Workbench). One key per attempt. */
  release?: (templateId: string, version: string, idempotencyKey: string) => Promise<ReleaseResult>;
  /** Issue a Test pass from the template's Test release. */
  issueTest?: (input: IssueTestInput) => Promise<PassDetailDto>;
  /** A sample print of a design as a PDF; the host adds its own credentials. None: the action is hidden. */
  printSample?: (orgId: string, body: PrintDesignPreview, signal?: AbortSignal) => Promise<Blob>;
  /** Hands a blob to the browser as a download; the sample PDF goes through it. */
  saveBlob?: (blob: Blob, name: string) => void;
  /** Wallets the platform has not released in this host's mode: they have no tab, tile or mode. */
  unreleased?: ReadonlySet<'google' | 'samsung'>;
  extras?: DesignerExtras;
}

const HostContext = createContext<DesignerHost | null>(null);

/**
 * Mounts a host. The Workbench and anonymous hosts pin the client, mode and org for the shared
 * tools under it too; admin's already are the defaults (the session, the switch, the URL).
 * Hosts are built once (`useMemo`): a new object re-renders every part of the designer.
 */
export function DesignerHostProvider({
  host,
  children,
}: {
  host: DesignerHost;
  children: ReactNode;
}) {
  return (
    <HostContext.Provider value={host}>
      {host.kind === 'admin' ? (
        children
      ) : (
        <ToolScopeProvider
          api={host.api}
          client={`${host.kind}:${host.orgId ?? ''}`}
          mode={host.mode}
          orgId={host.orgId}
        >
          {children}
        </ToolScopeProvider>
      )}
    </HostContext.Provider>
  );
}

const signIn = () =>
  Promise.reject(new ApiError({ status: 401, code: 'unauthorized', detail: 'Sign in to design.' }));

/** A saved version's file: its bytes never change, so a session keeps them. Brand and other paths are fetched fresh. */
const VERSION_FILE = /\/templates\/[^/]+\/versions\/[^/]+\/assets\//;

const aborted = (signal: AbortSignal) =>
  signal.reason ?? new DOMException('The file load was cancelled.', 'AbortError');

/** Waits for `file`, or gives up at once when `signal` aborts; the shared request goes on for the others. */
function untilAborted(file: Promise<Blob>, signal: AbortSignal): Promise<Blob> {
  if (signal.aborted) return Promise.reject(aborted(signal));
  return new Promise((resolve, reject) => {
    const stop = () => reject(aborted(signal));
    signal.addEventListener('abort', stop, { once: true });
    file.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/**
 * One request per file: callers asking for a path already in flight share it (the card, the images list
 * and the stamps strip ask for the same files, and a re-render restarts a load), and a saved version's
 * file stays for the life of the loader. A failure is never kept, so the next ask tries again.
 */
export function sharedLoader(
  fetchFile: (path: string) => Promise<Blob>,
): DesignerHost['loadAsset'] {
  const files = new Map<string, Promise<Blob>>();
  return (path, signal) => {
    let file = files.get(path);
    if (!file) {
      const request = fetchFile(path);
      file = request;
      files.set(path, request);
      request.then(
        () => {
          if (!VERSION_FILE.test(path)) files.delete(path);
        },
        () => files.delete(path),
      );
    }
    return signal ? untilAborted(file, signal) : file;
  };
}

/** No client: every call is refused before it leaves the page. */
export const signedOutApi: ToolApi = {
  get: signIn,
  post: signIn,
  put: signIn,
  patch: signIn,
  deleteJson: signIn,
  delete: signIn,
  action: signIn,
};

/** Fetches a file's bytes; a missing file is an ApiError with its status. */
export async function fetchBytes(path: string, init: RequestInit): Promise<Blob> {
  const res = await fetch(path, init);
  if (!res.ok)
    throw new ApiError({
      status: res.status,
      code: 'asset_unavailable',
      detail: 'A file did not load.',
    });
  return res.blob();
}

/** POSTs a JSON body and reads the bytes back (a PDF); a refusal is an ApiError with its status. */
export async function postBytes(path: string, body: unknown, init: RequestInit): Promise<Blob> {
  const res = await fetch(path, {
    ...init,
    method: 'POST',
    headers: { ...init.headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw new ApiError({ status: res.status, code: 'print_sample', detail: 'The sample failed.' });
  return res.blob();
}

/** Admin's route for each place: its router links and `adminHref` both follow this. */
export function adminPlace(
  place: DesignerPlace,
  orgId: string | undefined,
): { path: string; query: Record<string, string> } {
  if (place.to === 'zones') return { path: '/admin/scanning', query: { tab: 'zones' } };
  const path = `/admin/templates/${encodeURIComponent(place.templateId)}`;
  if (place.to === 'channels') return { path, query: { tab: 'channels' } };
  return { path, query: orgId ? { orgId } : {} };
}

/** A place's address in admin, with `extra` query (the Workbench adds its org and Test). */
export function adminHref(
  place: DesignerPlace,
  orgId?: string,
  extra: Record<string, string> = {},
): string {
  const { path, query } = adminPlace(place, orgId);
  const qs = new URLSearchParams({ ...query, ...extra }).toString();
  return qs ? `${path}?${qs}` : path;
}

function AdminAddressLink({ place, ...rest }: DesignerLinkProps) {
  return <a href={adminHref(place)} {...rest} />;
}

export const noStep = () => null;

const noFiles = () =>
  Promise.reject(new ApiError({ status: 404, code: 'asset_unavailable', detail: 'No file.' }));
const noPasses = async () => [];

/**
 * A part of the designer rendered on its own (a section in a unit test) has no host. It has no
 * client, loads no files, links to admin addresses, and cannot edit, save or release.
 */
const STANDALONE: DesignerHost = {
  kind: 'standalone',
  orgId: undefined,
  orgName: undefined,
  mode: 'test',
  api: signedOutApi,
  loadAsset: noFiles,
  searchPasses: noPasses,
  allows: { edit: false, save: false, publishLive: false },
  Link: AdminAddressLink,
  crumbs: () => [],
  useReleaseStep: noStep,
};

export function useDesignerHost(): DesignerHost {
  return useContext(HostContext) ?? STANDALONE;
}

const ADMIN_KEY: readonly string[] = [];

/**
 * Appended to the core's query keys: nothing for admin (its keys stay as they were), else the
 * host's client and mode, so answers never cross hosts. Matches `useToolKey` under the provider.
 */
export function useHostKey(): readonly string[] {
  const { kind, orgId, mode } = useDesignerHost();
  return useMemo(
    () => (kind === 'admin' ? ADMIN_KEY : [`${kind}:${orgId ?? ''}`, mode]),
    [kind, orgId, mode],
  );
}

/** A place as the host links it, or as text when it links nowhere. */
export function PlaceLink(props: DesignerLinkProps) {
  const { Link } = useDesignerHost();
  if (Link) return <Link {...props} />;
  return <span className={props.className}>{props.children}</span>;
}
