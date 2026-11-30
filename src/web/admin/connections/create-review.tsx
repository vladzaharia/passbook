import { Callout } from '../../ui/index.ts';

/** What blocks each step of the create wizard, by step. */
export function createErrors(o: {
  orgId: string | undefined;
  type: string | undefined;
  name: string;
  config: Record<string, string>;
  missingFile: boolean;
  mapping: Record<string, string>;
  lifeError: string | undefined;
  blockCreate: boolean;
}) {
  return {
    connector: {
      ...(o.orgId ? {} : { org: 'Pick an organization.' }),
      ...(o.type ? {} : { type: 'Pick a source.' }),
    },
    config: {
      ...o.config,
      ...(o.name.trim() ? {} : { name: 'Name it.' }),
      ...(o.missingFile ? { file: 'Choose a file.' } : {}),
    },
    mapping: o.mapping,
    lifecycle: o.lifeError ? { life: o.lifeError } : {},
    review: o.blockCreate ? { block: 'Add a template and mappings.' } : {},
  };
}

/** Above the review sections: why a create may do nothing, or be refused. */
export function ReviewNotes({
  noMappings,
  autoCreate,
  blocked,
}: {
  noMappings: boolean;
  autoCreate: boolean;
  blocked: boolean;
}) {
  if (!noMappings && !blocked) return null;
  return (
    <div className="flex flex-col gap-3">
      {noMappings ? (
        <Callout tone="warning" title="No mappings">
          {autoCreate
            ? 'Passes cannot be created without mappings. Add them on Mapping.'
            : 'Records reach passes only through mappings.'}
        </Callout>
      ) : null}
      {blocked ? (
        <p className="text-sm text-danger">
          Creating passes needs a template and mappings. Turn it off or add them.
        </p>
      ) : null}
    </div>
  );
}
