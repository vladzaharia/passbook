package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public final class DisplayModelTest {
    private static final float D = 2f;
    private static final DisplayModel.DisplayInfo DEFAULT = new DisplayModel.DisplayInfo(0, 1080, 2400, D, false);
    private static final DisplayModel.DisplayInfo HDMI = new DisplayModel.DisplayInfo(2, 3840, 2160, D, true);
    private static final DisplayModel.DisplayInfo SUNMI = new DisplayModel.DisplayInfo(3, 1280, 800, D, true);
    private static final DisplayModel.DisplayInfo REAR = new DisplayModel.DisplayInfo(4, 904, 1160, D, true);

    private static JSONObject json(String text) throws Exception { return new JSONObject(text); }

    private static DisplayModel.Surface size(DisplayModel.DisplayInfo d) {
        return DisplayModel.surface(d.widthPx(), d.heightPx(), d.density());
    }

    private static JSONArray regions(DisplayModel model) throws Exception {
        return model.addRegions(LayoutModel.displaysEvent(2, "tablet", false, 2000, 1200, D)).getJSONArray("regions");
    }

    @Test public void noDisplaysListsOnlyMain() throws Exception {
        DisplayModel model = new DisplayModel();
        assertEquals(1, regions(model).length());
        assertNull(DisplayModel.pickExternal(List.of(DEFAULT), -1));
        assertFalse(model.capability().getBoolean("available"));
        assertTrue(model.capability().getBoolean("supported"));
        assertTrue(model.hardware().isEmpty());
    }

    @Test public void pickExternalSkipsTheDefaultNonPresentationAndTheRearDisplay() {
        assertEquals(HDMI, DisplayModel.pickExternal(List.of(DEFAULT, HDMI, SUNMI), -1));
        assertEquals(SUNMI, DisplayModel.pickExternal(List.of(DEFAULT, HDMI, SUNMI), 2));
        assertNull(DisplayModel.pickExternal(List.of(new DisplayModel.DisplayInfo(5, 100, 100, D, false)), -1));
        assertNull(DisplayModel.pickExternal(List.of(REAR), 4));
    }

    @Test public void externalIsListedInCssPxAsPresentation() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(SUNMI));
        JSONObject region = regions(model).getJSONObject(1);
        assertEquals("external", region.getString("id"));
        assertEquals("presentation", region.getString("kind"));
        assertEquals(640.0, region.getDouble("width"), 0);
        assertEquals(400.0, region.getDouble("height"), 0);
        assertTrue(region.getBoolean("available"));
        assertTrue(model.capability().getBoolean("available"));
        assertEquals("display", model.hardware().get(0).kind());
    }

    @Test public void rearDisplayListedOnlyWhenOffered() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setRear(DisplayModel.Rear.NONE, null);
        assertEquals(1, regions(model).length());
        model.setRear(DisplayModel.Rear.UNAVAILABLE, size(REAR));
        JSONObject outer = regions(model).getJSONObject(1);
        assertEquals("outer", outer.getString("id"));
        assertEquals("rearArea", outer.getString("kind"));
        assertFalse(outer.getBoolean("available"));
        assertEquals("notOffered", outer.getString("reason"));
        model.setRear(DisplayModel.Rear.AVAILABLE, size(REAR));
        assertTrue(regions(model).getJSONObject(1).getBoolean("available"));
    }

    @Test public void assignOpensCustomerAndAnOmittedRegionGoesOff() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(HDMI));
        model.setRear(DisplayModel.Rear.AVAILABLE, size(REAR));
        assertTrue(model.assign(json("{\"outer\":\"customer\",\"external\":\"customer\"}")).ok());
        assertEquals(List.of(new DisplayModel.Action(true, "outer"), new DisplayModel.Action(true, "external")), model.reconcile());
        assertTrue(model.reconcile().isEmpty());
        assertTrue(model.assign(json("{\"external\":\"customer\"}")).ok());
        assertEquals(List.of(new DisplayModel.Action(false, "outer")), model.reconcile());
        assertTrue(model.assign(json("{\"external\":\"off\"}")).ok());
        assertEquals(List.of(new DisplayModel.Action(false, "external")), model.reconcile());
    }

    @Test public void refusalsApplyNothing() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(HDMI));
        assertTrue(model.assign(json("{\"external\":\"customer\"}")).ok());
        model.reconcile();
        assertEquals("UNSUPPORTED_ROLE", model.assign(json("{\"external\":\"customer\",\"outer\":\"operator\"}")).code());
        assertEquals("UNSUPPORTED_ROLE", model.assign(json("{\"external\":\"scanner\"}")).code());
        assertEquals("UNSUPPORTED_ROLE", model.assign(json("{\"external\":\"auto\"}")).code());
        assertEquals("REGION_UNAVAILABLE", model.assign(json("{\"external\":\"customer\",\"outer\":\"customer\"}")).code());
        assertEquals("UNSUPPORTED", model.assign(json("{\"main\":\"customer\"}")).code());
        assertEquals("UNSUPPORTED", model.assign(json("{\"external\":5}")).code());
        assertEquals("UNSUPPORTED", model.assign("customer").code());
        assertEquals("UNSUPPORTED", model.assign(null).code());
        assertTrue(model.reconcile().isEmpty());
        assertTrue(model.isOpen("external"));
    }

    @Test public void unavailableRearRefusesCustomer() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setRear(DisplayModel.Rear.UNAVAILABLE, size(REAR));
        assertEquals("REGION_UNAVAILABLE", model.assign(json("{\"outer\":\"customer\"}")).code());
        assertTrue(model.assign(json("{\"outer\":\"off\"}")).ok());
    }

    @Test public void hdmiAttachedThenRemovedTearsDownAndForgetsTheRole() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(HDMI));
        model.assign(json("{\"external\":\"customer\"}"));
        model.reconcile();
        model.setExternal(null);
        assertEquals(List.of(new DisplayModel.Action(false, "external")), model.reconcile());
        assertEquals(1, regions(model).length());
        model.setExternal(size(HDMI));
        assertTrue("replugged display stays black until assigned again", model.reconcile().isEmpty());
    }

    @Test public void rearRoleSurvivesUntilItBecomesAvailable() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setRear(DisplayModel.Rear.AVAILABLE, size(REAR));
        model.assign(json("{\"outer\":\"customer\"}"));
        model.reconcile();
        model.setRear(DisplayModel.Rear.UNAVAILABLE, size(REAR));
        assertEquals(List.of(new DisplayModel.Action(false, "outer")), model.reconcile());
        model.setRear(DisplayModel.Rear.AVAILABLE, size(REAR));
        assertEquals(List.of(new DisplayModel.Action(true, "outer")), model.reconcile());
    }

    @Test public void goneForgetsTheRole() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setRear(DisplayModel.Rear.AVAILABLE, size(REAR));
        model.assign(json("{\"outer\":\"customer\"}"));
        model.reconcile();
        model.gone("outer");
        assertFalse(model.isOpen("outer"));
        assertTrue(model.reconcile().isEmpty());
    }

    @Test public void displayPostGoesOnlyToALoadedRegionAndIsBounded() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(HDMI));
        model.setRear(DisplayModel.Rear.AVAILABLE, size(REAR));
        model.assign(json("{\"outer\":\"customer\",\"external\":\"customer\"}"));
        model.reconcile();
        JSONObject message = json("{\"a\":1}");
        assertNull("page not loaded yet", model.route("external", message));
        model.loaded("external", true);
        assertEquals("{\"a\":1}", model.route("external", message));
        assertNull("the other region is not loaded", model.route("outer", message));
        assertNull(model.route("main", message));
        assertNull(model.route("external", null));
        assertNull(model.route("external", JSONObject.NULL));
        assertEquals("\"hi\"", model.route("external", "hi"));
        assertNull(model.route("external", "x".repeat(DisplayModel.POST_MAX_BYTES)));
        assertEquals(List.of("external"), model.loadedRegions());
        model.loaded("external", false);
        assertNull(model.route("external", message));
    }

    @Test public void resetClosesEverythingAndForgetsRoles() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(HDMI));
        model.setRear(DisplayModel.Rear.AVAILABLE, size(REAR));
        model.assign(json("{\"outer\":\"customer\",\"external\":\"customer\"}"));
        model.reconcile();
        assertEquals(List.of(new DisplayModel.Action(false, "outer"), new DisplayModel.Action(false, "external")), model.reset());
        assertTrue(model.reconcile().isEmpty());
        assertFalse(model.capability().getBoolean("active"));
    }

    @Test public void lockedDeviceKeepsSecondariesOff() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(HDMI));
        model.assign(json("{\"external\":\"customer\"}"));
        model.reconcile();
        model.setSecondariesOff(true);
        assertEquals(List.of(new DisplayModel.Action(false, "external")), model.reconcile());
        assertFalse(regions(model).getJSONObject(1).getBoolean("available"));
        assertEquals("REGION_UNAVAILABLE", model.assign(json("{\"external\":\"customer\"}")).code());
    }

    @Test public void roleUrlIsOnTheTrustedOrigin() {
        assertEquals("https://passbook.mobile/scan?display-role=customer&region=external",
            DisplayModel.url("https://passbook.mobile", "external"));
    }

    @Test public void capabilityTracksActive() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(HDMI));
        assertFalse(model.capability().getBoolean("active"));
        model.assign(json("{\"external\":\"customer\"}"));
        model.reconcile();
        assertTrue(model.capability().getBoolean("active"));
        assertEquals("active", model.hardware().get(0).state());
    }

    @Test public void suspendClosesEverythingButKeepsTheWishes() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(HDMI));
        assertTrue(model.assign(json("{\"external\":\"customer\"}")).ok());
        model.reconcile();
        assertTrue(model.isOpen("external"));
        List<DisplayModel.Action> closed = model.suspend();
        assertEquals(List.of(new DisplayModel.Action(false, "external")), closed);
        assertFalse(model.isOpen("external"));
        assertEquals(List.of(new DisplayModel.Action(true, "external")), model.reconcile());
    }

    @Test public void suspendWithNothingOpenDoesNothing() {
        assertTrue(new DisplayModel().suspend().isEmpty());
    }

    @Test public void rearPendingIsAFlagTheGlueReads() {
        DisplayModel model = new DisplayModel();
        assertFalse(model.rearPending());
        model.setRearPending(true);
        assertTrue(model.rearPending());
    }

    @Test public void theRearDisplayIsNeverTheExternalPick() {
        assertEquals(HDMI, DisplayModel.pickExternal(List.of(REAR, HDMI), REAR.id()));
        assertNull(DisplayModel.pickExternal(List.of(REAR), REAR.id()));
        // Once the session has ended the id is forgotten and the panel is a candidate again.
        assertEquals(REAR, DisplayModel.pickExternal(List.of(REAR), -1));
    }

    private static JSONObject brandingOp(String branding, String extra) throws Exception {
        return json("{\"op\":\"customerBranding\",\"branding\":" + branding + extra + "}");
    }

    private static final String SHA = "a".repeat(64);

    @Test public void brandingAcceptsTheContractShapeAndTrimsTheName() throws Exception {
        JSONObject relay = DisplayModel.branding(brandingOp("{\"name\":\"  Henry's \",\"accent\":\"#aBc123\",\"logoSha\":\"" + SHA + "\"}", ",\"sound\":true"));
        assertEquals("Henry's", relay.getJSONObject("branding").getString("name"));
        assertTrue(relay.getBoolean("sound"));
        JSONObject nulls = DisplayModel.branding(brandingOp("{\"name\":\"A\",\"accent\":null,\"logoSha\":null}", ""));
        assertEquals(JSONObject.NULL, nulls.getJSONObject("branding").get("accent"));
        assertFalse(nulls.has("sound"));
    }

    @Test public void timeZoneIsRelayedAtTheTopLevelAndBrandingStaysThreeKeys() throws Exception {
        String b = "{\"name\":\"A\",\"accent\":null,\"logoSha\":null}";
        JSONObject relay = DisplayModel.branding(brandingOp(b, ",\"timeZone\":\"America/Los_Angeles\""));
        assertEquals("America/Los_Angeles", relay.getString("timeZone"));
        assertEquals(3, relay.getJSONObject("branding").length());
        assertFalse(DisplayModel.branding(brandingOp(b, "")).has("timeZone"));
    }

    @Test public void anInvalidTimeZoneDropsOnlyTheField() throws Exception {
        String b = "{\"name\":\"A\",\"accent\":null,\"logoSha\":null}";
        for (String bad : new String[] {"\"" + "a".repeat(65) + "\"", "\"../x\"", "5", "null", "\"\"", "\"UTC/\""}) {
            JSONObject relay = DisplayModel.branding(brandingOp(b, ",\"timeZone\":" + bad));
            assertEquals("A", relay.getJSONObject("branding").getString("name"));
            assertFalse(bad, relay.has("timeZone"));
        }
        assertNull(DisplayModel.branding(brandingOp("{\"name\":\"A\",\"accent\":null,\"logoSha\":null,\"timeZone\":\"UTC\"}", ",\"timeZone\":\"UTC\"")));
    }

    @Test public void brandingDropsAnythingOffTheContract() throws Exception {
        assertNull(DisplayModel.branding(json("{\"op\":\"customerBranding\"}")));
        assertNull(DisplayModel.branding(brandingOp("{\"name\":\"A\",\"accent\":null}", "")));
        assertNull(DisplayModel.branding(brandingOp("{\"name\":\"A\",\"accent\":null,\"logoSha\":null,\"extra\":1}", "")));
        assertNull(DisplayModel.branding(brandingOp("{\"name\":\"   \",\"accent\":null,\"logoSha\":null}", "")));
        assertNull(DisplayModel.branding(brandingOp("{\"name\":\"" + "x".repeat(121) + "\",\"accent\":null,\"logoSha\":null}", "")));
        assertNull(DisplayModel.branding(brandingOp("{\"name\":\"A\",\"accent\":\"red\",\"logoSha\":null}", "")));
        assertNull(DisplayModel.branding(brandingOp("{\"name\":\"A\",\"accent\":null,\"logoSha\":\"ABC\"}", "")));
        assertNull(DisplayModel.branding(brandingOp("{\"name\":\"A\",\"accent\":null,\"logoSha\":null}", ",\"sound\":\"yes\"")));
        assertNull(DisplayModel.branding(brandingOp("{\"name\":5,\"accent\":null,\"logoSha\":null}", "")));
    }

    @Test public void subframeDocumentsOnAnotherOriginAreBlocked() {
        String o = "https://wallet.example";
        java.util.Map<String, String> html = java.util.Map.of("Accept", "text/html,application/xhtml+xml");
        java.util.Map<String, String> image = java.util.Map.of("Accept", "image/png,*/*;q=0.8");
        assertFalse(DisplayModel.blocked(o, o, true, java.util.Map.of()));
        assertFalse(DisplayModel.blocked(o, o, false, html));
        assertTrue(DisplayModel.blocked("https://wallet.example", "https://evil.example", true, image));
        assertTrue(DisplayModel.blocked(o, "https://evil.example", false, html));
        assertTrue(DisplayModel.blocked(o, "https://evil.example", false, java.util.Map.of("accept", "TEXT/HTML")));
        assertFalse(DisplayModel.blocked(o, "https://cdn.example", false, image));
        assertFalse(DisplayModel.blocked(o, "https://cdn.example", false, null));
    }

    @Test public void idsAreOneToHundredCharacters() {
        assertFalse(DisplayModel.validId(""));
        assertFalse(DisplayModel.validId(null));
        assertTrue(DisplayModel.validId("a"));
        assertTrue(DisplayModel.validId("x".repeat(100)));
        assertFalse(DisplayModel.validId("x".repeat(101)));
    }

    @Test public void signatureChangesOnlyWhenWhatIsReportedChanges() throws Exception {
        DisplayModel model = new DisplayModel();
        String none = model.signature();
        model.setExternal(size(HDMI));
        String listed = model.signature();
        assertFalse(none.equals(listed));
        model.setExternal(size(HDMI));
        assertEquals(listed, model.signature());
        model.assign(json("{\"external\":\"customer\"}"));
        model.reconcile();
        assertFalse(listed.equals(model.signature()));
    }

    @Test public void bytesAreCountedLikeJsonStringify() throws Exception {
        // JSON.stringify leaves "/" alone; org.json writes "\\/".
        assertEquals("{\"u\":\"a/b\"}".length(), DisplayModel.jsonBytes(json("{\"u\":\"a/b\"}")));
        assertEquals(2 + 3 * 2, DisplayModel.jsonBytes("\u00e9\u00e9\u00e9"));
        assertEquals(2 + 3 + 3 + 1, DisplayModel.jsonBytes("\u2028\u2029x"));
    }

    @Test public void aMessageAtTheLimitPassesAndOneByteOverIsDropped() throws Exception {
        DisplayModel model = new DisplayModel();
        model.setExternal(size(HDMI));
        model.assign(json("{\"external\":\"customer\"}"));
        model.reconcile();
        model.loaded("external", true);
        assertEquals("DISPLAY_MESSAGE_MAX_BYTES", 16384, DisplayModel.POST_MAX_BYTES);
        // 16384 bytes serialized: two quotes plus slashes, which org.json would count double.
        String atLimit = "/".repeat(DisplayModel.POST_MAX_BYTES - 2);
        assertNotNull(model.route("external", atLimit));
        assertNull(model.route("external", atLimit + "/"));
    }
}
