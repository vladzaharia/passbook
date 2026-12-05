package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class DeviceModeReaderTest {
    @Test
    public void readsTheApiPathNotThePage() {
        assertEquals("https://passbook.mobile/api/v1/scan/device/type", DeviceModeReader.url("https://passbook.mobile"));
    }
}
