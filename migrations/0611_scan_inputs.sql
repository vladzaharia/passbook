-- Simultaneous inputs (I1): the single `reader` choice is gone, and a Staff device's `nfcReader.use = false` becomes `inputs.nfcExternal = 'off'`. `nfc_reader.use` stays for the previous Worker; kiosks keep their own default.
UPDATE scanners SET settings = json_remove(settings, '$.reader') WHERE json_type(settings, '$.reader') IS NOT NULL;
UPDATE scanning_sessions SET settings = json_remove(settings, '$.reader') WHERE json_type(settings, '$.reader') IS NOT NULL;
UPDATE scanning_devices SET overrides = json_remove(overrides, '$.reader') WHERE json_type(overrides, '$.reader') IS NOT NULL;
UPDATE scanning_devices SET overrides = json_patch(overrides, '{"inputs":{"nfcExternal":"off"}}') WHERE nfc_reader IS NOT NULL AND json_type(nfc_reader, '$.use') = 'false';
