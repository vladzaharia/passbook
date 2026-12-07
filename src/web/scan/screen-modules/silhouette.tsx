import type { AcceptedPass } from './types.ts';

const initial = (p: AcceptedPass) => (p.art?.logoText || p.name).trim().charAt(0).toUpperCase();

/** Fallback for a pass with no render data: its own colours, a logo block and one bar. No text but the initial. */
export function Silhouette({ pass }: { pass: AcceptedPass }) {
  const { bg, fg } = pass.colors;
  const ticket = pass.style === 'eventTicket' || pass.style === 'boardingPass';
  const band = pass.style === 'storeCard' || pass.style === 'coupon' || pass.style === 'generic';
  return (
    <svg className="sm-sil" viewBox="0 0 64 92" aria-hidden="true" data-style={pass.style}>
      <rect width="64" height="92" rx="4" fill={bg} />
      {band ? <rect y="16" width="64" height="24" fill={fg} opacity=".14" /> : null}
      {ticket ? (
        <path d="M6 55.5h52" stroke={fg} strokeWidth=".7" strokeDasharray="1.4 1.6" opacity=".5" />
      ) : null}
      <rect x="5" y="4.5" width="9" height="9" rx="2.2" fill={fg} opacity=".95" />
      <text x="9.5" y="11.6" fontSize="6.4" fontWeight="800" textAnchor="middle" fill={bg}>
        {initial(pass)}
      </text>
      <rect x="5" y={band ? 27 : 40} width="38" height="6" rx="3" fill={fg} />
      <rect x="18" y="59" width="28" height="28" rx="3" fill="#fff" />
    </svg>
  );
}
