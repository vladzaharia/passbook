import { useEffect, useRef } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type {
  NativeScannerCapabilities,
  ScanDeviceCapabilities,
} from '../../../shared/contracts/scanning-sessions.ts';
import { reportedCapabilities } from '../../../shared/scan-surfaces.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { HARDWARE_EVENT, reportedHardware, withoutNativeHardware } from '../hardware/report.ts';
import { DRAFT_HEALTH_EVENT, draftHealth } from '../machine/draft-health.ts';
import { RESOLVED_PRESET_EVENT, resolvedPreset } from '../marquee/resolved-preset.ts';
import {
  getNativeCapabilities,
  NATIVE_CAPABILITIES_EVENT,
} from '../platform/native-capabilities.ts';

export function deviceCapabilities(native?: NativeScannerCapabilities): ScanDeviceCapabilities {
  return reportedCapabilities({
    width: Math.max(1, Math.min(32768, Math.round(innerWidth))),
    height: Math.max(1, Math.min(32768, Math.round(innerHeight))),
    touch: matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0,
    camera: typeof navigator.mediaDevices?.getUserMedia === 'function' ? 'unknown' : 'unavailable',
    keyboard: true,
    nativeBarcode: native?.platform === 'android',
    // Kinds and counts only: the shell's names and ids stay on the device.
    ...(native ? { native: withoutNativeHardware(native) } : {}),
    ...(reportedHardware()?.length ? { hardware: reportedHardware() ?? [] } : {}),
    ...(draftHealth.failures() > 0 ? { draftFailures: draftHealth.failures() } : {}),
    ...(resolvedPreset.get() ? { marqueePreset: resolvedPreset.get() ?? undefined } : {}),
    surfaces: ['phone'],
    preferred: 'phone',
  });
}
/** Reporting capabilities never requests permission or changes the device's authentication. */
export function useDeviceReport(
  api: ScanApi,
  session: ScanSession | null,
  refetch: () => Promise<void>,
) {
  const current = useRef(session);
  current.current = session;
  const scannerId = session?.workspace?.device.id;
  useEffect(() => {
    if (!scannerId) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | null = null;
    const report = async () => {
      request?.abort();
      const ac = new AbortController();
      request = ac;
      try {
        const caps = deviceCapabilities(getNativeCapabilities());
        if (typeof navigator.mediaDevices?.enumerateDevices === 'function') {
          try {
            if (
              (await navigator.mediaDevices.enumerateDevices()).some((d) => d.kind === 'videoinput')
            )
              caps.camera = 'available';
          } catch {
            caps.camera = 'unknown';
          }
        }
        if (disposed || ac.signal.aborted) return;
        const next = await api.reportDevice(caps, { signal: ac.signal });
        if (
          !disposed &&
          next &&
          next.device.effectiveSurface !== current.current?.workspace?.device.effectiveSurface
        )
          await refetch();
        delete document.documentElement.dataset.scanReport;
      } catch (error) {
        if (!ac.signal.aborted && !disposed)
          document.documentElement.dataset.scanReport = 'pending';
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void report(), 300);
    };
    const onNativeCapabilities = () => schedule();
    void report();
    window.addEventListener('resize', schedule);
    window.addEventListener('online', schedule);
    window.addEventListener(NATIVE_CAPABILITIES_EVENT, onNativeCapabilities);
    window.addEventListener(HARDWARE_EVENT, schedule);
    window.addEventListener(DRAFT_HEALTH_EVENT, schedule);
    window.addEventListener(RESOLVED_PRESET_EVENT, schedule);
    window.addEventListener('focus', schedule);
    return () => {
      disposed = true;
      request?.abort();
      clearTimeout(timer);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('online', schedule);
      window.removeEventListener('focus', schedule);
      window.removeEventListener(HARDWARE_EVENT, schedule);
      window.removeEventListener(DRAFT_HEALTH_EVENT, schedule);
      window.removeEventListener(RESOLVED_PRESET_EVENT, schedule);
      window.removeEventListener(NATIVE_CAPABILITIES_EVENT, onNativeCapabilities);
    };
  }, [api, scannerId, refetch]);
}
