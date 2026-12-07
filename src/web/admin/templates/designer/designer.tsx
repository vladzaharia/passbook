import { type ReactNode, useCallback, useMemo, useReducer, useRef, useState } from 'react';
import type { ValidationIssue } from '@/passkit/types.ts';
import type { OpContext } from '@/shared/designer-ops/apply.ts';
import type { DesignDoc, Selection } from '@/shared/designer-ops/doc.ts';
import type { Op } from '@/shared/designer-ops/types.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { PHONE, useMediaQuery } from '../../../lib/media.ts';
import { SaveBar, toast, UnsavedChangesDialog, useUnsavedChangesGuard } from '../../../ui/index.ts';
import { KeepProvider } from '../../../ui/keep.tsx';
import { type Template, versionNumber } from '../versions.ts';
import { useDesignCheck } from './api.ts';
import { DesignerProvider } from './context.tsx';
import { type CreateDesign, useCreateFlow } from './create-flow.ts';
import { DesignerModeView, RestoredNotice } from './designer-body.tsx';
import { undoKeys, useFocusOnAdd } from './designer-effects.ts';
import { DesignerHeader } from './designer-header.tsx';
import { type DesignerMode, ModeSwitch, printMode, useDesignerModes } from './designer-modes.tsx';
import { clearDraft } from './drafts.ts';
import { useGoalFlow } from './goal-flow.tsx';
import { useDesignerHost } from './host.tsx';
import { Issues } from './issues.tsx';
import { useOrgBrandedPass } from './org-logo-text.ts';
import {
  canRedo,
  canUndo,
  designerReducer,
  initialState,
  isDirty,
  validSelection,
} from './reducer.ts';
import { useSaveFlow } from './save-flow.ts';
import { useStampsPreview } from './stamp-preview.ts';
import { useDesignerIssues } from './use-designer-issues.ts';
import { useDraftPersistence } from './use-draft-persistence.ts';
import type { WalletName } from './wallets/roles-model.ts';
import { useWalletChannels } from './wallets/use-wallet-channels.ts';
import './designer.css';

/** A template that cannot be changed: the card and its issues stay, the structure is inert. */
export interface ReadOnlyDesign {
  /** Why it is read only, with the way out. */
  notice: ReactNode;
  /** The built pass to show; the dry run is not available for it. */
  passJson: Record<string, unknown> | null;
  issues: readonly ValidationIssue[];
}

export interface DesignerProps {
  template: Template;
  /** Where drafts of this template are kept (person, organisation, template). */
  draftKey: string;
  /** The version the draft starts from. */
  base: { version: string; doc: DesignDoc };
  /** A draft from an earlier visit, shown instead of the base. */
  draft: DesignDoc | null;
  assetBase: (version: string) => string;
  readOnly?: ReadOnlyDesign;
  /** Shown under the title, before the designer: the stale-draft question. */
  prompt?: ReactNode;
  /** A draft of a blueprint: Create template makes the template; nothing exists before. */
  create?: CreateDesign;
  /** The mode and wallet to open on (the page's `?mode=wallets&wallet=samsung`). */
  view?: { mode?: DesignerMode | undefined; wallet?: WalletName | undefined };
  /** `compact` tightens the tab and head rows at phone width; admin keeps the default. */
  density?: 'default' | 'compact';
  /** The mode or the focused wallet changed: the page keeps its address in step. */
  onView?: (mode: DesignerMode, wallet: WalletName | undefined) => void;
}

export function Designer({
  template,
  draftKey,
  base,
  draft,
  assetBase,
  readOnly: lockedByPage,
  prompt,
  create,
  view,
  density = 'default',
  onView,
}: DesignerProps) {
  const templateId = template.id;
  const name = template.name;
  const phone = useMediaQuery(PHONE);
  const { orgId: selectedOrg, allows, extras, unreleased } = useDesignerHost();
  // A host that cannot edit gets a read-only designer whatever the page asked for.
  const readOnly = useMemo<ReadOnlyDesign | undefined>(
    () =>
      lockedByPage ??
      (allows.edit ? undefined : { notice: null, passJson: base.doc.passJson, issues: [] }),
    [lockedByPage, allows.edit, base.doc.passJson],
  );
  const [version, setVersion] = useState(base.version);
  const [state, dispatch] = useReducer(designerReducer, undefined, () =>
    initialState(draft ?? base.doc, base.doc),
  );
  const [restored, setRestored] = useState(draft !== null);
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(state.doc);
  latest.current = state.doc;
  const dirty = isDirty(state);
  const select = useMemo(() => validSelection(state), [state]);
  const base_ = assetBase(version);
  const stamps = useStampsPreview(state.doc, base_);
  const check = useDesignCheck(
    templateId,
    state.doc,
    !readOnly,
    stamps.checkCount,
    create ? { orgId: create.orgId, name: create.name } : undefined,
  );
  const shownPass = useOrgBrandedPass(check.lastBuilt);

  const edit = useCallback(
    (op: Op, merge?: string, ctx?: OpContext) => {
      if (!readOnly)
        dispatch({ type: 'edit', op, at: Date.now(), ...(merge ? { merge } : {}), ...ctx });
    },
    [readOnly],
  );
  const choose = useCallback((s: Selection) => dispatch({ type: 'select', select: s }), []);
  const wallets = useWalletChannels(create ? undefined : templateId, selectedOrg, unreleased);
  const modes = useDesignerModes({
    select: state.select,
    dispatch,
    root,
    wallets: wallets.listed,
    initial: view ?? {},
    onView,
    print: printMode(state.doc.manifest.paper),
  });
  const { mode, setMode, focusTarget, openWallets } = modes;
  const modeSwitch = (
    <ModeSwitch
      mode={mode}
      options={modes.options}
      onChange={modes.changeMode}
      compact={density === 'compact'}
    />
  );
  const inHead = density === 'compact' && phone && Boolean(extras);

  useFocusOnAdd(state, focusTarget);

  useDraftPersistence(readOnly ? null : draftKey, version, state.doc, dirty);

  const { issues, blocking, ready, loadFailed } = useDesignerIssues(
    state.doc,
    readOnly,
    check.data?.report.issues,
  );
  const checking = (readOnly ? false : check.checking) || !ready;
  const blocked = () =>
    !ready || check.isError || check.checking || check.isPlaceholderData || !check.data?.report.ok
      ? null
      : blocking;
  const live = useRef({ blocked, checking: check.checking || !ready });
  live.current = { blocked, checking: check.checking || !ready };
  const issuesList = (
    <Issues
      issues={issues}
      checking={checking}
      failed={
        check.isError && !readOnly
          ? errorMessage(check.error)
          : loadFailed
            ? 'The checks did not load. Reload the page.'
            : undefined
      }
    />
  );
  const created = useCreateFlow(create, blocked);
  // A new template is unsaved until Create template, edits or not.
  const guard = useUnsavedChangesGuard(!readOnly && (create ? created.made === null : dirty));
  const flow = useSaveFlow({
    templateId,
    draftKey,
    latest,
    savedDoc: state.saved,
    draftBase: version,
    blocked: () => live.current.blocked(),
    checking: () => live.current.checking,
    dispatch,
    onSaved: (v) => {
      toast.success(`Saved v${versionNumber(template, v) ?? template.versions.length + 1}`);
      setVersion(v);
      setRestored(false);
    },
  });
  const goalFlow = useGoalFlow(templateId, template.passCount, state, edit, flow, check.checking);

  const api = useMemo(
    () => ({
      state: { ...state, select },
      doc: state.doc,
      edit,
      select: choose,
      focusTarget,
      openWallets,
      dispatch,
      assetBase: base_,
      readOnly: Boolean(readOnly),
      stamps: stamps.slider,
      orgId: selectedOrg,
    }),
    [
      state,
      select,
      edit,
      choose,
      focusTarget,
      openWallets,
      base_,
      readOnly,
      stamps.slider,
      selectedOrg,
    ],
  );

  return (
    <DesignerProvider value={api}>
      <KeepProvider>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: shortcuts for the whole designer */}
        <div ref={root} data-designer="" onKeyDown={undoKeys(phone || Boolean(readOnly), dispatch)}>
          <DesignerHeader
            modes={inHead ? modeSwitch : undefined}
            templateId={templateId}
            name={name}
            create={create}
            template={template}
            undoRedo={
              phone || readOnly
                ? null
                : { canUndo: canUndo(state), canRedo: canRedo(state), dispatch }
            }
          />
          {readOnly?.notice}
          {prompt}
          {inHead ? null : modeSwitch}
          {restored && !phone && !readOnly ? (
            <RestoredNotice
              onDiscard={() => {
                dispatch({ type: 'reset', doc: state.saved });
                clearDraft(draftKey);
                setRestored(false);
              }}
            />
          ) : null}
          <DesignerModeView
            mode={mode}
            onPass={() => setMode('pass')}
            templateId={templateId}
            creating={Boolean(create)}
            orgId={selectedOrg}
            readOnly={readOnly}
            phone={phone}
            doc={state.doc}
            passJson={shownPass}
            checking={check.checking}
            issues={issues}
            issuesList={issuesList}
            wallets={wallets}
            wallet={modes.wallet}
            onWallet={modes.setWallet}
            edit={edit}
            assetBase={base_}
            stripUrl={stamps.stripUrl}
          />
          {extras && phone ? (
            <extras.PhoneBar
              dirty={create ? created.made === null : dirty}
              saving={create ? created.saving : flow.saving}
              onSave={create ? () => created.run(state.doc) : goalFlow.onSave}
            />
          ) : null}
          {phone || readOnly || !allows.save ? null : (
            <SaveBar
              data-tour="dz-save"
              dirty={create ? created.made === null : dirty}
              saving={create ? created.saving : flow.saving}
              saveLabel={create ? 'Create template' : 'Save version'}
              onSave={create ? () => created.run(state.doc) : goalFlow.onSave}
              onDiscard={() => {
                dispatch({ type: 'reset', doc: state.saved });
                clearDraft(draftKey);
                setRestored(false);
              }}
            />
          )}
          {goalFlow.dialog}
          <UnsavedChangesDialog blocker={guard} />
        </div>
      </KeepProvider>
    </DesignerProvider>
  );
}
