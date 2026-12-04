-- A device's layout is set by an admin and never `auto`. Where the stored layout is `auto`, keep what it resolved to:
-- Console stays Console, everything else (Handheld, a kiosk, a terminal) becomes Handheld; a kiosk is never a Console.
-- One filtered UPDATE reading the row it writes and its scanner's role, so the result does not depend on row or migration order. The CHECK keeps accepting `auto` for reads.
UPDATE scanning_devices
  SET surface = CASE WHEN effective_surface = 'operator'
    AND scanner_id NOT IN (SELECT id FROM scanners WHERE device_role = 'kiosk') THEN 'operator' ELSE 'phone' END
  WHERE surface = 'auto';
