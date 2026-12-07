import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { InfoLine } from './info-line.tsx';
import type { ModuleSize } from './types.ts';

export interface WifiProps {
  network: string;
  /** Absent for an open network. */
  password?: string;
  size?: ModuleSize;
  className?: string;
}

/** M7. Network name and password as text. A blank network renders nothing. */
export function Wifi({ network, password, size = 'M', className }: WifiProps) {
  const name = network.trim();
  if (!name) return null;
  return (
    <InfoLine icon="wifi" label={CUSTOMER_COPY.wifi} kind="wifi" size={size} className={className}>
      <b>{name}</b>
      {password ? (
        <em className="sm-pw">{CUSTOMER_COPY.wifiPassword.replace('{password}', password)}</em>
      ) : null}
    </InfoLine>
  );
}
