package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONObject;
import org.junit.Test;

/** Replays the recorded intents under {@code resources/scan-engines/<vendor>/} into reads. */
public class ScanEnginesTest {
    private static Hardware.Vendor vendor(String name) {
        return Hardware.VENDORS.stream().filter(v -> v.name().equals(name)).findFirst().orElseThrow();
    }

    private static File[] fixtures(String name) throws Exception {
        File dir = new File(ScanEnginesTest.class.getResource("/scan-engines/" + name).toURI());
        File[] files = dir.listFiles((d, n) -> n.endsWith(".json"));
        assertNotNull(name, files);
        return files;
    }

    private static Map<String, Object> extras(JSONObject json) throws Exception {
        Map<String, Object> out = new HashMap<>();
        for (java.util.Iterator<String> keys = json.keys(); keys.hasNext();) {
            String key = keys.next();
            Object value = json.get(key);
            out.put(key, value instanceof JSONObject bytes
                ? bytes.getString("utf8").getBytes(StandardCharsets.UTF_8) : value);
        }
        return out;
    }

    @Test public void everyVendorHasQrCode128AndPdf417Fixtures() throws Exception {
        for (Hardware.Vendor v : Hardware.VENDORS) {
            Set<String> names = new java.util.HashSet<>();
            for (File f : fixtures(v.name())) names.add(f.getName());
            assertTrue(v.name(), names.containsAll(Set.of("qr.json", "code128.json", "pdf417.json", "crlf.json", "aim.json")));
        }
    }

    @Test public void eachRecordedIntentBecomesItsRead() throws Exception {
        int replayed = 0;
        for (Hardware.Vendor v : Hardware.VENDORS) {
            for (File f : fixtures(v.name())) {
                JSONObject json = new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
                String label = v.name() + "/" + f.getName();
                assertEquals(label, v.action(), json.getString("action"));
                assertEquals(label, v.verified(), json.getBoolean("verified"));
                ScanEngines.Read read = ScanEngines.parse(v, extras(json.getJSONObject("extras")));
                assertNotNull(label, read);
                JSONObject expect = json.getJSONObject("expect");
                assertEquals(label, expect.getString("value"), read.value());
                assertEquals(label, v.name(), read.engine());
                assertEquals(label, expect.isNull("symbology") ? null : expect.getString("symbology"), read.symbology());
                replayed++;
            }
        }
        assertTrue(replayed >= 6 * 5);
    }

    @Test public void cleaningStripsTrailingLineEndsAndAimPrefixOnly() {
        assertEquals("ABC", ScanEngines.clean("ABC\r\n"));
        assertEquals("ABC", ScanEngines.clean("]C0ABC\n"));
        assertEquals("]1ABC", ScanEngines.clean("]1ABC"));
        assertEquals("A\nB", ScanEngines.clean("A\nB\n"));
        assertNull(ScanEngines.clean(null));
    }

    @Test public void emptyOrControlReadsAreRefused() {
        Hardware.Vendor sunmi = vendor("sunmi");
        assertNull(ScanEngines.parse(sunmi, Map.of()));
        assertNull(ScanEngines.parse(sunmi, Map.of("data", "\r\n")));
        assertNull(ScanEngines.parse(sunmi, Map.of("data", "a\u0000b")));
        assertNull(ScanEngines.parse(sunmi, Map.of("data", 42)));
    }

    @Test public void bytePayloadsAreBoundedAndMustBeUtf8() {
        Hardware.Vendor honeywell = vendor("honeywell");
        assertEquals("ABC", ScanEngines.parse(honeywell, Map.of("dataBytes", "ABC".getBytes(java.nio.charset.StandardCharsets.UTF_8))).value());
        assertNull(ScanEngines.parse(honeywell, Map.of("dataBytes", new byte[8193])));
        assertNull(ScanEngines.parse(honeywell, Map.of("dataBytes", new byte[] {'A', (byte) 0xFF, 'B'})));
    }

    @Test public void honeywellUsesOwnAction() {
        assertEquals("im.plrs.passbook.reader.action.HONEYWELL_SCAN", vendor("honeywell").action());
    }

    @Test public void symbologyNamesMapToStableNames() {
        Hardware.Vendor zebra = vendor("zebra");
        assertEquals("qr", ScanEngines.symbology(zebra, "LABEL-TYPE-QRCODE"));
        assertEquals("ean13", ScanEngines.symbology(zebra, "LABEL-TYPE-EAN13"));
        assertEquals("upca", ScanEngines.symbology(zebra, "LABEL-TYPE-UPCA"));
        assertEquals("itf", ScanEngines.symbology(zebra, "LABEL-TYPE-I2OF5"));
        assertNull(ScanEngines.symbology(zebra, "LABEL-TYPE-MAXICODE"));
        assertEquals("pdf417", ScanEngines.symbology(vendor("honeywell"), "r"));
        assertNull(ScanEngines.symbology(vendor("honeywell"), "?"));
        assertNull(ScanEngines.symbology(zebra, 7));
    }

    @Test public void unverifiedEnginesAreOffUntilTheToggleIsOn() {
        Set<String> installed = Set.of("com.symbol.datawedge", "com.ubx.scanner");
        List<Hardware.Vendor> off = Hardware.present(installed, "Zebra Technologies", false);
        assertEquals(List.of("zebra"), off.stream().map(Hardware.Vendor::name).toList());
        List<Hardware.Vendor> on = Hardware.present(installed, "Datalogic", true);
        assertEquals(List.of("zebra", "urovo", "datalogic"), on.stream().map(Hardware.Vendor::name).toList());
        assertTrue(Hardware.present(Set.of(), "Datalogic", false).isEmpty());
    }

    @Test public void datalogicIsDetectedByMakerAndAddsItsCategory() {
        List<Hardware.Vendor> found = Hardware.present(Set.of(), "DATALOGIC", true);
        Hardware.Registration reg = Hardware.registration("", found);
        assertEquals(List.of("com.datalogic.decodewedge.decode_action"), reg.actions());
        assertTrue(reg.categories().contains("com.datalogic.decodewedge.decode_category"));
        assertTrue(reg.categories().contains("android.intent.category.DEFAULT"));
    }

    @Test public void onlyTheTriggerKeysOfVendorsInUseAreConsumed() {
        List<Hardware.Vendor> zebra = List.of(vendor("zebra"));
        assertTrue(ScanEngines.consumesKey(zebra, 103));
        assertFalse(ScanEngines.consumesKey(zebra, 520));
        assertFalse(ScanEngines.consumesKey(zebra, 29));
        assertFalse(ScanEngines.consumesKey(List.of(), 103));
        assertTrue(ScanEngines.consumesKey(List.of(vendor("urovo")), 521));
    }
}
