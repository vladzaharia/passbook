import * as Primitive from '@radix-ui/react-dropdown-menu';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { useIgnoreOpeningGesture } from '../../ui/dropdown-menu.tsx';

const CHECK_ITEM =
  'relative flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-base text-fg outline-hidden max-sm:min-h-11 pointer-coarse:min-h-11 data-highlighted:bg-state-hover-tint data-highlighted:text-fg-strong [&_svg]:size-4 [&_svg]:shrink-0';

export function CheckItem({
  icon,
  checked,
  onCheckedChange,
  disabled,
  children,
}: {
  icon: ReactNode;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const opening = useIgnoreOpeningGesture();
  return (
    <Primitive.CheckboxItem
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      onSelect={(e) => e.preventDefault()}
      {...opening}
      className={CHECK_ITEM}
    >
      <span className="text-fg-muted">{icon}</span>
      <span className="flex-1">{children}</span>
      <Primitive.ItemIndicator>
        <Check aria-hidden className="text-accent-fg" />
      </Primitive.ItemIndicator>
    </Primitive.CheckboxItem>
  );
}
