-- Simultaneous inputs (I1): a Staff device's `nfcReader.use = false` becomes `inputs.nfcExternal = 'off'`. `reader` stays until I5; `nfc_reader.use` stays for the previous Worker; kiosks keep their own default.
UPDATE scanning_devices SET overrides = json_patch(overrides, '{"inputs":{"nfcExternal":"off"}}') WHERE nfc_reader IS NOT NULL AND json_type(nfc_reader, '$.use') = 'false';
