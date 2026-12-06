-- Stored tag levels become accepted codes: `off` takes no tag, `secure` no Basic tag, `basic` all of them.
-- An unknown value takes no tag. The legacy `tags.level` and `tags.min` keys are removed.
UPDATE scanners SET settings = json_remove(
  CASE
    WHEN coalesce(json_extract(settings, '$.tags.level'), json_extract(settings, '$.tags.min')) = 'basic' THEN settings
    ELSE json_set(settings, '$.checkIn', json_set(
      coalesce(json_extract(settings, '$.checkIn'), '{}'),
      '$.acceptedCodes',
      json((
        SELECT json_group_array(k.value) FROM json_each(
          CASE WHEN json_type(settings, '$.checkIn.acceptedCodes') = 'array'
            THEN json_extract(settings, '$.checkIn.acceptedCodes')
            ELSE '["live","secure-nfc","basic-nfc","typed","print"]' END
        ) AS k
        WHERE k.value <> 'basic-nfc'
          AND (coalesce(json_extract(settings, '$.tags.level'), json_extract(settings, '$.tags.min')) = 'secure'
               OR k.value <> 'secure-nfc')
      ))
    ))
  END,
  '$.tags.level', '$.tags.min')
WHERE json_valid(settings)
  AND (json_type(settings, '$.tags.level') IS NOT NULL OR json_type(settings, '$.tags.min') IS NOT NULL);

UPDATE scanning_sessions SET settings = json_remove(
  CASE
    WHEN coalesce(json_extract(settings, '$.tags.level'), json_extract(settings, '$.tags.min')) = 'basic' THEN settings
    ELSE json_set(settings, '$.checkIn', json_set(
      coalesce(json_extract(settings, '$.checkIn'), '{}'),
      '$.acceptedCodes',
      json((
        SELECT json_group_array(k.value) FROM json_each(
          CASE WHEN json_type(settings, '$.checkIn.acceptedCodes') = 'array'
            THEN json_extract(settings, '$.checkIn.acceptedCodes')
            ELSE '["live","secure-nfc","basic-nfc","typed","print"]' END
        ) AS k
        WHERE k.value <> 'basic-nfc'
          AND (coalesce(json_extract(settings, '$.tags.level'), json_extract(settings, '$.tags.min')) = 'secure'
               OR k.value <> 'secure-nfc')
      ))
    ))
  END,
  '$.tags.level', '$.tags.min')
WHERE json_valid(settings)
  AND (json_type(settings, '$.tags.level') IS NOT NULL OR json_type(settings, '$.tags.min') IS NOT NULL);
