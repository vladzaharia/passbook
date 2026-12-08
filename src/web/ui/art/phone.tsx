import { Art, type ArtProps } from './base.tsx';

export function PhoneArt(props: ArtProps) {
  return (
    <Art name="phone" {...props}>
      <g data-part="f">
        <rect className="o" x="36" y="25" width="24" height="40" rx="6" />
        <rect className="s" x="39" y="30" width="18" height="28" rx="3" />
        <path d="M45 27.5h6M45 61.5h6" />
      </g>
      <g data-part="p" data-b="">
        <rect className="o" x="64" y="6" width="16" height="20" rx="2" />
        <path d="M67 11h6m-6 4h10m-10 4h8" />
      </g>
      <circle data-part="u" className="a" cx="62" cy="30" r="4" />
    </Art>
  );
}
