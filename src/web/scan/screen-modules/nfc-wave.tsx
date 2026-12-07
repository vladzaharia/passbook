/** The contactless symbol on the 48 grid: a dot and three arcs about it, all one stroke, centred in the box. */
const CX = 13.6;
const CY = 24;
const HALF = (40 * Math.PI) / 180;
const RADII = [8, 15.5, 23] as const;
const r2 = (n: number) => Math.round(n * 100) / 100;

const arc = (r: number) => {
  const x = r2(CX + r * Math.cos(HALF));
  const dy = r2(r * Math.sin(HALF));
  return `M${x} ${r2(CY - dy)}A${r} ${r} 0 0 1 ${x} ${r2(CY + dy)}`;
};

/** Children for a 48x48 svg whose stroke is set by the caller. The arcs sit in `.wv` so a caller can pulse them. */
export function NfcWave({ dot = 2.4 }: { dot?: number }) {
  return (
    <>
      <circle cx={CX} cy={CY} r={dot} fill="currentColor" stroke="none" />
      <g className="wv">
        {RADII.map((r) => (
          <path key={r} d={arc(r)} />
        ))}
      </g>
    </>
  );
}
