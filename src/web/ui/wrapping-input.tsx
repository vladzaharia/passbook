import { useLayoutEffect, useRef } from 'react';
import { Textarea, type TextareaProps } from './input.tsx';

function resize(element: HTMLTextAreaElement) {
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
}

/** Show the entire value during document review, while storing a single line. */
export function WrappingInput({ value, onChange, ...props }: TextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element && !globalThis.CSS?.supports?.('field-sizing', 'content')) resize(element);
  });
  useLayoutEffect(() => {
    const element = ref.current;
    if (
      !element ||
      globalThis.CSS?.supports?.('field-sizing', 'content') ||
      typeof ResizeObserver === 'undefined'
    )
      return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      resize(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <Textarea
      {...props}
      ref={ref}
      rows={1}
      value={value}
      spellCheck={false}
      className="min-h-9 resize-none field-sizing-content pointer-coarse:min-h-11"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
      }}
      onChange={(event) => {
        event.target.value = event.target.value.replace(/[\r\n]+/g, ' ');
        onChange?.(event);
      }}
    />
  );
}
