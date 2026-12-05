import { createElement } from 'react';
import {
  type LiveCodeNode,
  type LiveCodePaint,
  type LiveCodeScheme,
  type LiveCodeState,
  type LiveCodeTone,
  liveCodeSvg,
} from '@/shared/live-code-mark.ts';

export interface LiveCodeMarkProps {
  /** Pixel size: the Tick below 16, the Modules from 16. Default 24. */
  size?: number;
  tone?: LiveCodeTone;
  state?: LiveCodeState;
  /** Foil Run stops for a light or a dark surface. Mono follows `currentColor`. */
  scheme?: LiveCodeScheme;
  /** Brand tone: three ring stops and the head, in Foil Run's shape. Defaults to Foil Run. */
  paint?: LiveCodePaint;
  /** Decorative next to the word LiveCode; otherwise the mark is labelled. */
  decorative?: boolean;
  className?: string;
}
type FormProps = Omit<LiveCodeMarkProps, 'size'> & { size?: number };

const el = (n: LiveCodeNode, key: number): React.ReactElement => {
  const { class: cls, style, ...rest } = n.a;
  const props: Record<string, unknown> = { key, ...rest };
  if (cls !== undefined) props.className = cls;
  if (typeof style === 'string') {
    const [name, value] = style.split(':');
    props.style = { [name as string]: value };
  }
  return createElement(n.tag, props, ...(n.kids ?? []).map(el));
};

function Svg({
  form,
  decorative,
  className,
  ...spec
}: FormProps & { form: 'mark' | 'lockup' | 'pill' }) {
  const s = liveCodeSvg({ ...spec, form });
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: aria-label or aria-hidden is set from props
    <svg
      xmlns="http://www.w3.org/2000/svg"
      className={className ? `${s.className} ${className}` : s.className}
      width={s.width}
      height={s.height}
      viewBox={s.viewBox}
      fill="none"
      {...s.root}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': s.label })}
    >
      {s.kids.map(el)}
    </svg>
  );
}

/** The LiveCode mark: Tick under 16 px, Modules from 16 px. */
export const LiveCodeMark = (p: LiveCodeMarkProps) => <Svg form="mark" {...p} />;
/** The mark and the word, outlined; `size` is the height. */
export const LiveCodeLockup = (p: LiveCodeMarkProps) => <Svg form="lockup" {...p} />;
/** The word and a Tick on a rounded plate; `size` is the height. */
export const LiveCodePill = (p: LiveCodeMarkProps) => <Svg form="pill" {...p} />;
