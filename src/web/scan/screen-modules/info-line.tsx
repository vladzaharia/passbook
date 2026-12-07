import type { ReactNode } from 'react';
import { PICTOGRAMS } from '../../../generated/pictograms.ts';
import { useSvg } from '../../ui/svg-markup.tsx';
import type { ModuleSize } from './types.ts';
import './info.css';

export type InfoIcon = 'clock' | 'cal' | 'msg' | 'wifi' | 'help';

const PATH: Record<Exclude<InfoIcon, 'help'>, string> = {
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2',
  cal: 'M6.5 5h11A2.5 2.5 0 0 1 20 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-10A2.5 2.5 0 0 1 6.5 5zM4 10h16M8.5 3v4M15.5 3v4',
  msg: 'M6 4h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6l-4 4v-4H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  wifi: 'M3 9.5a14 14 0 0 1 18 0M6 13a9.5 9.5 0 0 1 12 0M9 16.5a5 5 0 0 1 6 0M12 19.5h.01',
};

/** Help uses the shared desk pictogram; clock, calendar, message and Wi-Fi have none in the set, so they stay as paths. */
function DeskPictogram() {
  const svg = useSvg(PICTOGRAMS.desk);
  return (
    <span className="sm-pg sm-pg-set" aria-hidden="true">
      {svg}
    </span>
  );
}

export interface InfoLineProps {
  /** Absent when the tile leads with its own picture (the QR). */
  icon?: InfoIcon;
  lead?: ReactNode;
  label: string;
  kind: string;
  size: ModuleSize;
  className?: string;
  children: ReactNode;
}

/** The shared one-tile frame of M3 to M8: pictogram, then one bold line and an optional quiet tail. */
export function InfoLine({ icon, lead, label, kind, size, className, children }: InfoLineProps) {
  return (
    <section
      className={['sm-mod sm-info', `sm-info-${size}`, `sm-${kind}`, className ?? '']
        .filter(Boolean)
        .join(' ')}
      aria-label={label}
    >
      {lead}
      {icon === 'help' ? <DeskPictogram /> : null}
      {icon && icon !== 'help' ? (
        <svg className="sm-pg" viewBox="0 0 24 24" aria-hidden="true">
          <path d={PATH[icon]} />
        </svg>
      ) : null}
      <span className="sm-t">{children}</span>
    </section>
  );
}
