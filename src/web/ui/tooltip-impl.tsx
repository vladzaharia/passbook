import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { useContext } from 'react';
import { cn } from '../lib/cn.ts';
import { nameWrapper } from './popper-region.ts';
import type { TooltipConfig, TooltipProps } from './tooltip.tsx';
import { TooltipContainerContext } from './tooltip-container.ts';

/**
 * Radix and floating-ui weigh ~19 kB gzip; tooltip.tsx loads this file after first paint. Each
 * tooltip has its own Radix provider (one at the root would remount the app), so there is no
 * skip-delay between neighbouring tooltips.
 */
export function TooltipImpl({
  content,
  children,
  side = 'top',
  className,
  config,
}: TooltipProps & { config: TooltipConfig }) {
  const container = useContext(TooltipContainerContext);
  return (
    <TooltipPrimitive.Provider {...config}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal container={container}>
          <TooltipPrimitive.Content
            ref={(node) => nameWrapper(node, 'Tip')}
            side={side}
            sideOffset={6}
            className={cn(
              'wl-tip z-50 max-w-xs rounded-md border border-border bg-surface-overlay px-2 py-1 text-xs text-fg-strong shadow-elevation-2',
              className,
            )}
          >
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
