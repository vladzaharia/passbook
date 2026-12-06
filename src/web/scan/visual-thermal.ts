import type { ThermalLevel } from './result/thermal-card.tsx';

/** `?thermal=slow|off` shows the phone-heat card in the wide pane. */
export function thermalFromUrl(params = new URLSearchParams(location.search)) {
  const level = params.get('thermal');
  return level === 'slow' || level === 'off' ? { level: level as ThermalLevel } : undefined;
}
