import { Label, SegmentedControl, type SegmentedControlProps } from '../../../ui/index.ts';

/** A segmented choice under a visible label, full width like the block editors'. */
export function Choice<V extends string>(props: Omit<SegmentedControlProps<V>, 'block'>) {
  return (
    <div className="flex min-w-0 flex-col">
      <Label className="mb-2">{props.label}</Label>
      <SegmentedControl {...props} block />
    </div>
  );
}
