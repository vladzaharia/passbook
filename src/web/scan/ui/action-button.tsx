import type { ButtonHTMLAttributes } from 'react';

export interface ActionButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  /** `gray` is the outlined action; `filled` is the accent. */
  variant?: 'gray' | 'filled';
  /** `square` is an icon button (torch, wallet); `fixed` is a short fixed width (Done). */
  shape?: 'square' | 'fixed';
  /** The primary action; the e2e hook. */
  primary?: boolean;
}

/** One button of the result sheet's action row, or an icon button in the input bar. */
export function ActionButton({
  variant = 'gray',
  shape,
  primary,
  className,
  ...props
}: ActionButtonProps) {
  return (
    <button
      type="button"
      className={['scan-dock-btn', className].filter(Boolean).join(' ')}
      data-variant={variant}
      data-shape={shape === 'square' ? 'square' : undefined}
      data-size={shape === 'fixed' ? 'fixed' : undefined}
      data-testid={primary ? 'dock-primary' : undefined}
      {...props}
    />
  );
}
