import { Art, type ArtProps } from './base.tsx';

export function PhoneArt(props: ArtProps) {
  return (
    <Art name="phone" {...props}>
      <g data-part="f">
        <rect className="o" x="36" y="26" width="24" height="38" rx="4" />
        <rect className="s" x="37.5" y="33" width="21" height="24" />
        <path d="M36 33h24M36 57h24" />
      </g>
      <g data-part="p" data-b="">
        <rect className="o" x="64" y="6" width="16" height="20" rx="2" />
        <path d="M67 11h6m-6 4h10m-10 4h8" />
      </g>
      <circle data-part="u" className="a" cx="62" cy="30" r="4" />
    </Art>
  );
}
