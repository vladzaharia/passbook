import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { toast, useWizard, WizardDialog } from '@/web/ui/index.ts';
import { useCreateBrand } from './api.ts';
import { FIELD_STEP, HINTS, STEPS, useNewBrandForm } from './new-brand-form.ts';
import { BrandReview, StepIdentity, StepLook } from './new-brand-steps.tsx';

export function NewBrandDialog({
  orgId,
  open,
  onOpenChange,
  onCreated,
}: {
  orgId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (brandId: string) => void;
}) {
  const form = useNewBrandForm();
  const create = useCreateBrand(orgId);
  const w = useWizard({
    open,
    steps: STEPS.map((s) => ({
      ...s,
      summary:
        s.id === 'look'
          ? form.name.trim() || undefined
          : s.id === 'identity'
            ? (form.handle ?? undefined)
            : undefined,
    })),
    errors: form.errors,
    hints: HINTS,
    fieldStep: FIELD_STEP,
    onFinish: finish,
  });
  // A step-up answer opens the shared dialog; the retry skips a brand already made (useCreateBrand).
  async function finish(): Promise<void> {
    try {
      const brand = await create.mutateAsync({ body: form.body(), apple: form.apple });
      onOpenChange(false);
      toast.success(`${brand.name} created`);
      if (brand.id) onCreated(brand.id);
    } catch (cause) {
      if (!isStepUp(cause)) throw cause;
      requestStepUp({
        label: STEP_UP_ACTIONS.createBrand.label,
        retry: {
          label: STEP_UP_ACTIONS.createBrand.retry,
          run: () => finish().catch((e) => toast.error(e, STEP_UP_ACTIONS.createBrand.failed)),
        },
      });
    }
  }
  return (
    <WizardDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New brand"
      wizard={w}
      dirty={form.dirty}
      finishLabel="Create brand"
      busy={create.isPending}
    >
      {w.id === 'look' ? <StepLook form={form} errors={w.errors} /> : null}
      {w.id === 'identity' ? <StepIdentity form={form} /> : null}
      {w.id === 'review' ? <BrandReview form={form} onEdit={w.go} /> : null}
    </WizardDialog>
  );
}
