import { useState } from 'react';
import type { OrgMember, OrgRole } from '@/shared/contracts/org-membership.ts';
import { idpRoleNotice } from '@/shared/copy/org-roles.ts';
import { Button, Dialog, DialogContent, Form, useFormErrors } from '@/web/ui/index.ts';
import { OrgRolePicker } from '@/web/ui/roles/index.ts';

/** Edits one member's roles with the invite dialog's picker. */
export function ChangeRolesDialog({
  member,
  name,
  orgId,
  planHref,
  idpRoles,
  onClose,
  onSave,
}: {
  member: OrgMember | null;
  name: string;
  orgId: string;
  /** The Plan page; only with org:manage. */
  planHref?: string | undefined;
  /** Roles an org rule also maps to a Polaris ID group. */
  idpRoles?: readonly OrgRole[] | undefined;
  onClose: () => void;
  /** True when it saved; the caller toasts a failure and the dialog keeps the draft. */
  onSave: (member: OrgMember, roles: OrgRole[]) => Promise<boolean>;
}) {
  const [picked, setPicked] = useState<{ id: string; roles: OrgRole[] } | null>(null);
  const [saving, setSaving] = useState(false);
  // The picker starts from the member's roles each time the dialog opens on someone.
  const roles = member ? (picked?.id === member.id ? picked.roles : member.roles) : [];
  const check = useFormErrors({ roles: roles.length ? undefined : 'Choose at least one role.' });
  const notice = idpRoleNotice(
    roles.filter((role) => !member?.roles.includes(role)),
    idpRoles,
  );
  const dirty = member ? roles.join() !== member.roles.join() : false;

  function close() {
    setPicked(null);
    check.reset();
    onClose();
  }

  async function save() {
    if (!member) return;
    setSaving(true);
    const saved = await onSave(member, roles);
    setSaving(false);
    if (saved) close();
  }

  return (
    <Dialog open={member !== null} dirty={dirty} onOpenChange={(o) => !o && close()}>
      <DialogContent
        title={`Change roles for ${name}`}
        footer={
          <>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" form="change-roles" loading={saving} disabled={!dirty}>
              Save
            </Button>
          </>
        }
      >
        <Form id="change-roles" {...check.form} onValid={save}>
          <OrgRolePicker
            orgId={orgId}
            planHref={planHref}
            roles={roles}
            onChange={(next) => member && setPicked({ id: member.id, roles: next })}
            error={check.errors.roles}
            idPrefix="member-role"
          />
          {idpRoles?.length ? (
            <p role="status" className="mt-2 min-h-4 text-xs text-fg-muted">
              {notice}
            </p>
          ) : null}
        </Form>
      </DialogContent>
    </Dialog>
  );
}
