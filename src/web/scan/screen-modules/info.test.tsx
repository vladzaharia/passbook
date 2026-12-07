import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import '../../pass-card/sync-barcode.ts';
import { EventInfo } from './event.tsx';
import { GetPass } from './get-pass.tsx';
import { Help } from './help.tsx';
import { Hours } from './hours.tsx';
import { Message } from './message.tsx';
import { Wifi } from './wifi.tsx';

const TZ = 'America/Los_Angeles';
// 2026-12-06 22:00 in Los Angeles.
const TEN_PM = Date.parse('2026-12-07T06:00:00Z');
const SEVEN_PM = Date.parse('2026-12-07T03:00:00Z');
const NOON = Date.parse('2026-12-06T20:00:00Z');

describe('empty input renders nothing', () => {
  it.each([
    ['Hours', <Hours key="h" kind="openUntil" at={null} timeZone={TZ} />],
    ['Event', <EventInfo key="e" name="  " timeZone={TZ} />],
    ['GetPass', <GetPass key="g" url=" " />],
    ['Message', <Message key="m" text="" />],
    ['Wifi', <Wifi key="w" network="" />],
    ['Help', <Help key="p" show={false} />],
  ])('%s', (_name, el) => {
    const { container } = render(el);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('info modules', () => {
  it('Hours shows the time in the org zone', () => {
    render(<Hours kind="openUntil" at={TEN_PM} timeZone={TZ} now={NOON} />);
    expect(screen.getByText('Open until 10:00 PM')).toBeInTheDocument();
  });

  it('Hours names the weekday when it is not today', () => {
    render(<Hours kind="opensAt" at={TEN_PM + 86_400_000} timeZone={TZ} now={NOON} />);
    expect(screen.getByText(/^Opens Mon /)).toBeInTheDocument();
  });

  it('Hours falls back to the clock when now is absent', () => {
    vi.useFakeTimers({ now: NOON });
    try {
      const { unmount } = render(<Hours kind="opensAt" at={TEN_PM + 86_400_000} timeZone={TZ} />);
      expect(screen.getByText(/^Opens Mon /)).toBeInTheDocument();
      unmount();
      render(<Hours kind="openUntil" at={TEN_PM} timeZone={TZ} />);
      expect(screen.getByText('Open until 10:00 PM')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Event shows name, start and doors', () => {
    render(<EventInfo name="Harbor Nights" startsAt={TEN_PM} doorsAt={SEVEN_PM} timeZone={TZ} />);
    expect(screen.getByText('Harbor Nights')).toBeInTheDocument();
    expect(screen.getByText(/Sun 10:00 PM · Doors 7:00 PM/)).toBeInTheDocument();
  });

  it('GetPass draws a QR for the link', () => {
    render(<GetPass url="https://example.test/join" size="L" />);
    expect(screen.getByText('Scan to get a pass')).toBeInTheDocument();
    expect(screen.getByAltText('QR code to get a pass').getAttribute('src')).toMatch(
      /^data:image\/svg\+xml;base64,/,
    );
  });

  it('Message cuts at 80 characters', () => {
    render(<Message text={'a'.repeat(100)} />);
    expect(screen.getByText('a'.repeat(80))).toBeInTheDocument();
  });

  it('Wifi shows the name and password as text', () => {
    render(<Wifi network="RainCityFit" password="climb2026" />);
    expect(screen.getByText('RainCityFit')).toBeInTheDocument();
    expect(screen.getByText('Password climb2026')).toBeInTheDocument();
  });

  it('Wifi without a password shows the name only', () => {
    render(<Wifi network="Guest" />);
    expect(screen.queryByText(/Password/)).toBeNull();
  });

  it('Help shows Buddy only when asked', () => {
    const { container, rerender } = render(<Help />);
    expect(screen.getByText('Need help? Ask at the desk')).toBeInTheDocument();
    expect(container.querySelector('.sm-help-buddy')).toBeNull();
    rerender(<Help buddy />);
    expect(container.querySelector('.sm-help-buddy')).not.toBeNull();
  });

  it('passes axe', async () => {
    const { container } = render(
      <>
        <Hours kind="goodUntil" at={TEN_PM} timeZone={TZ} />
        <Wifi network="Guest" password="x1" size="S" />
        <Message text="Bags are checked at the door" size="L" />
      </>,
    );
    expect((await axe(container)).violations).toEqual([]);
  });
});
