import type { CSSProperties, ReactNode } from 'react';

/** One design unit of the strip: forms are drawn on a 1 px grid at scale K, then sized by --cp-u. */
export const K = 0.6;
export const u = (n: number): string => `calc(var(--cp-u) * ${Math.round(n * 100) / 100})`;

export type FormKind = 'wallet' | 'email' | 'card' | 'paper';
export type Tone = { bg: string; deep: string; fg: string; label: string };

/** Two sample template colourings; the forms carry no words. */
export const DAY: Tone = {
  bg: 'rgb(181,64,0)',
  deep: 'rgb(138,46,0)',
  fg: '#fff',
  label: 'rgb(255,238,221)',
};
export const MONTH: Tone = {
  bg: 'rgb(29,58,186)',
  deep: 'rgb(18,38,135)',
  fg: '#fff',
  label: 'rgb(207,224,255)',
};

const SIZE: Record<FormKind, [number, number]> = {
  wallet: [74, 150],
  email: [120, 92],
  card: [128, 81],
  paper: [76, 130],
};

function Blk({
  x,
  y,
  w,
  h,
  style,
  children,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  return (
    <span
      style={{
        position: 'absolute',
        left: u(x * K),
        top: u(y * K),
        width: u(w * K),
        height: u(h * K),
        ...style,
      }}
    >
      {children}
    </span>
  );
}

const r = (n: number): string => u(n * K);

/** The pass code square: white plate, three finders and two dots. */
function Code({ x, y, s }: { x: number; y: number; s: number }) {
  const c = s * 0.3;
  const i = s * 0.1;
  const dot = (a: number, b: number, z: number) => (
    <Blk x={a} y={b} w={z} h={z} style={{ borderRadius: r(z * 0.25), background: '#0b1020' }} />
  );
  return (
    <Blk x={x} y={y} w={s} h={s} style={{ borderRadius: r(s * 0.14), background: '#fff' }}>
      {dot(i, i, c)}
      {dot(s - i - c, i, c)}
      {dot(i, s - i - c, c)}
      {dot(s * 0.56, s * 0.56, s * 0.16)}
      {dot(s * 0.78, s * 0.62, s * 0.1)}
    </Blk>
  );
}

/** One form of a template as blocks: wallet phone, email, card, paper. */
export function Form({ kind, tone }: { kind: FormKind; tone: Tone }) {
  const [w, h] = SIZE[kind];
  const fg = (o: number): CSSProperties => ({
    background: tone.fg,
    opacity: o,
    borderRadius: r(2),
  });
  const lab: CSSProperties = { background: tone.label, borderRadius: r(2) };
  const box: CSSProperties = {
    position: 'relative',
    display: 'block',
    flex: 'none',
    width: u(w * K),
    height: u(h * K),
  };
  if (kind === 'wallet')
    return (
      <span
        style={{
          ...box,
          borderRadius: r(16),
          background: '#0a0d16',
          boxShadow: `inset 0 0 0 ${u(1.5)} rgb(255 255 255 / .24), 0 ${u(8)} ${u(20)} rgb(0 0 0 / .35)`,
        }}
      >
        <Blk x={28} y={6} w={18} h={5} style={{ borderRadius: 9, background: '#000' }} />
        <Blk x={6} y={16} w={62} h={112} style={{ borderRadius: r(7), background: tone.bg }} />
        <Blk x={12} y={23} w={11} h={11} style={{ ...lab, borderRadius: r(3) }} />
        <Blk x={27} y={26} w={24} h={4} style={fg(0.85)} />
        <Blk x={12} y={45} w={22} h={3} style={lab} />
        <Blk x={12} y={51} w={40} h={6} style={fg(1)} />
        <Blk x={12} y={64} w={16} h={3} style={lab} />
        <Blk x={38} y={64} w={16} h={3} style={lab} />
        <Code x={23} y={88} s={28} />
        <Blk x={27} y={140} w={20} h={3} style={{ background: 'rgb(255 255 255 / .5)' }} />
      </span>
    );
  if (kind === 'email')
    return (
      <span
        style={{
          ...box,
          borderRadius: r(8),
          background: '#eef1f7',
          boxShadow: `0 ${u(8)} ${u(20)} rgb(0 0 0 / .3)`,
        }}
      >
        <Blk
          x={0}
          y={0}
          w={120}
          h={18}
          style={{ background: tone.bg, borderRadius: `${r(8)} ${r(8)} 0 0` }}
        />
        <Blk x={7} y={4} w={10} h={10} style={lab} />
        <Blk x={8} y={27} w={56} h={5} style={{ background: '#2a3142', borderRadius: 2 }} />
        <Blk x={8} y={37} w={42} h={4} style={{ background: '#9aa3b5', borderRadius: 2 }} />
        <Blk x={8} y={64} w={52} h={14} style={{ background: '#000', borderRadius: r(4) }} />
        <Blk x={13} y={68} w={8} h={6} style={{ background: '#fff', borderRadius: 1 }} />
        <Blk x={25} y={70} w={28} h={2} style={{ background: 'rgb(255 255 255 / .7)' }} />
        <Blk x={74} y={25} w={38} h={56} style={{ background: tone.bg, borderRadius: r(5) }} />
        <Blk x={79} y={30} w={8} h={8} style={lab} />
        <Code x={81} y={54} s={24} />
      </span>
    );
  if (kind === 'card')
    return (
      <span
        style={{
          ...box,
          borderRadius: r(9),
          background: `linear-gradient(135deg, ${tone.bg}, ${tone.deep})`,
          boxShadow: `0 ${u(8)} ${u(20)} rgb(0 0 0 / .35)`,
        }}
      >
        <Blk x={10} y={10} w={16} h={16} style={{ ...lab, borderRadius: r(3) }} />
        <Blk x={32} y={15} w={40} h={5} style={fg(0.9)} />
        <Blk x={10} y={47} w={46} h={7} style={fg(1)} />
        <Blk x={10} y={60} w={30} h={4} style={lab} />
        <Code x={88} y={39} s={32} />
        <Blk
          x={0}
          y={0}
          w={128}
          h={81}
          style={{
            borderRadius: r(9),
            background: 'linear-gradient(115deg, rgb(255 255 255 / .2), transparent 42%)',
          }}
        />
      </span>
    );
  return (
    <span
      style={{
        ...box,
        borderRadius: r(4),
        background: '#fbf7ef',
        boxShadow: `0 ${u(8)} ${u(20)} rgb(0 0 0 / .3)`,
      }}
    >
      <Blk
        x={0}
        y={0}
        w={76}
        h={34}
        style={{ background: tone.bg, borderRadius: `${r(4)} ${r(4)} 0 0` }}
      />
      <Blk x={8} y={10} w={14} h={14} style={lab} />
      <Blk x={27} y={15} w={34} h={5} style={fg(0.9)} />
      <Blk x={8} y={45} w={48} h={6} style={{ background: '#2b2620', borderRadius: 2 }} />
      <Blk x={8} y={56} w={32} h={4} style={{ background: '#a59d8f', borderRadius: 2 }} />
      <Blk x={8} y={65} w={42} h={4} style={{ background: '#a59d8f', borderRadius: 2 }} />
      <Blk x={4} y={84} w={68} h={0} style={{ borderTop: '1.5px dashed #c4baa5', height: 0 }} />
      <Code x={24} y={94} s={28} />
    </span>
  );
}
