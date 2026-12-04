-- Print codes are re-derived from the print id; the v2 format changes every code, so no stored
-- reference matches any active print any more. Void them; the journal trigger records each one.
UPDATE pass_prints SET status = 'voided', voided_at = CAST(unixepoch('subsec') * 1000 AS INTEGER),
  void_cause = 'code_format'
WHERE status = 'active';
