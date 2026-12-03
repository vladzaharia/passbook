-- A device's layout is set by an admin and never `auto`. Where the stored layout is `auto`, keep what it resolved to:
-- Console stays Console, everything else (Handheld, a kiosk, a terminal) becomes Handheld. One filtered UPDATE reading only
-- the row it writes, so the result does not depend on row or migration order. The CHECK keeps accepting `auto` for reads.
UPDATE scanning_devices
  SET surface = CASE WHEN effective_surface = 'operator' THEN 'operator' ELSE 'phone' END
  WHERE surface = 'auto';
