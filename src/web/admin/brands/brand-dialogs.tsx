import type { Brand } from '@/shared/contracts/brands.ts';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { archiveBrandConfirm, retireAppleIdConfirm } from '@/web/lib/confirms-brands.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { ConfirmDialog, confirmWord, TypedConfirmDialog, toast } from '@/web/ui/index.ts';
import { useArchiveBrand, useRetireAppleId } from './api.ts';

export type BrandAsk = { kind: 'retire' | 'archive'; brand: Brand } | null;

/** The two confirms behind a brand's menu, shared by the list and the detail page. */
export function BrandDialogs({
  orgId,
  ask,
  onClose,
  onArchived,
}: {
  orgId: string;
  ask: BrandAsk;
  onClose: () => void;
  onArchived?: () => void;
}) {
  const retire = useRetireAppleId(orgId);
  const archive = useArchiveBrand(orgId);
  const brand = ask?.brand;
  const open = (k: 'retire' | 'archive') => ask?.kind === k;
  const close = (o: boolean) => !o && onClose();
  const retireCopy =
    brand?.apple &&
    retireAppleIdConfirm({ passTypeId: brand.apple.passTypeIdentifier, passes: brand.passes });
  const moveFirst = brand && brand.templates > 0;
  return (
    <>
      {retireCopy && brand?.apple ? (
        <TypedConfirmDialog
          open={open('retire')}
          onOpenChange={close}
          title={retireCopy.title}
          confirmLabel={retireCopy.confirmLabel}
          description={retireCopy.description}
          word={confirmWord({ title: brand.name })}
          onConfirm={async function retireNow(): Promise<void> {
            try {
              await retire.mutateAsync({
                identityId: brand.apple?.identityId ?? '',
                confirm: brand.name,
              });
              toast.success('Apple ID retiring');
            } catch (cause) {
              if (!isStepUp(cause)) throw cause;
              // The dialog closes; Confirmed offers the retire the person already typed the name for.
              requestStepUp({
                label: STEP_UP_ACTIONS.retireApple.label,
                retry: {
                  label: STEP_UP_ACTIONS.retireApple.retry,
                  run: () =>
                    retireNow().catch((e) => toast.error(e, STEP_UP_ACTIONS.retireApple.failed)),
                },
              });
            }
          }}
        >
          <code className="block truncate font-mono text-xs text-fg-muted">
            {brand.apple.passTypeIdentifier}
          </code>
        </TypedConfirmDialog>
      ) : null}
      {brand ? (
        <ConfirmDialog
          open={open('archive')}
          onOpenChange={close}
          title={archiveBrandConfirm(brand.name).title}
          description={
            moveFirst
              ? `Move its ${brand.templates} ${brand.templates === 1 ? 'template' : 'templates'} first.`
              : archiveBrandConfirm(brand.name).description
          }
          confirmLabel={archiveBrandConfirm(brand.name).confirmLabel}
          destructive
          hideConfirm={!!moveFirst}
          onConfirm={async () => {
            if (!brand.id) return;
            await archive.mutateAsync(brand.id);
            toast.success(`${brand.name} archived`);
            onArchived?.();
          }}
        />
      ) : null}
    </>
  );
}
