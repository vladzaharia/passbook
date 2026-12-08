package im.plrs.passbook.reader;

import android.Manifest;
import android.app.admin.DevicePolicyManager;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.input.InputManager;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.os.Vibrator;
import android.view.InputDevice;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** Capabilities and hardware inventory: the {@code capabilities} event and what makes it change. */
final class HardwareHandler implements BridgeHandler {
    private final ReaderContext ctx;
    private final NfcHandler nfc;
    private final CameraManager cameraManager;
    private final InputManager inputManager;
    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { hardwareChanged(); }
    };
    private final InputManager.InputDeviceListener inputListener = new InputManager.InputDeviceListener() {
        @Override public void onInputDeviceAdded(int deviceId) { hardwareChanged(); }
        @Override public void onInputDeviceRemoved(int deviceId) { hardwareChanged(); }
        @Override public void onInputDeviceChanged(int deviceId) { hardwareChanged(); }
    };
    private final CameraManager.AvailabilityCallback cameraAvailability = new CameraManager.AvailabilityCallback() {
        @Override public void onCameraAvailable(String cameraId) { if (ctx.foreground) hardwareChanged(); }
        @Override public void onCameraUnavailable(String cameraId) { if (ctx.foreground) hardwareChanged(); }
    };
    private final Runnable hardwareReport;

    HardwareHandler(ReaderContext ctx, NfcHandler nfc) {
        this.ctx = ctx; this.nfc = nfc;
        hardwareReport = () -> { if (ctx.foreground) report(); };
        cameraManager = ctx.activity.getSystemService(CameraManager.class);
        inputManager = ctx.activity.getSystemService(InputManager.class);
        ctx.report = this::report;
    }

    @Override public void onResume() {
        if (cameraManager != null) cameraManager.registerAvailabilityCallback(cameraAvailability, ctx.handler);
        if (inputManager != null) inputManager.registerInputDeviceListener(inputListener, ctx.handler);
        IntentFilter usb = new IntentFilter(UsbManager.ACTION_USB_DEVICE_ATTACHED);
        usb.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        usb.addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED);
        ContextCompat.registerReceiver(ctx.activity, usbReceiver, usb, ContextCompat.RECEIVER_NOT_EXPORTED);
        report();
    }

    @Override public void onPause() {
        if (cameraManager != null) cameraManager.unregisterAvailabilityCallback(cameraAvailability);
        if (inputManager != null) inputManager.unregisterInputDeviceListener(inputListener);
        ctx.activity.unregisterReceiver(usbReceiver); ctx.handler.removeCallbacks(hardwareReport);
        report();
    }

    @Override public void onConfigurationChanged(Configuration next) {
        // Rotation or a keyboard being attached no longer recreates the activity; only the hardware list can change.
        hardwareChanged();
    }

    /** True when a broadcast-intent scanner is set up or a vendor engine is present (N7); Phase B reports it as the barcode input. */
    boolean barcodePresent() {
        return ctx.config != null && Hardware.barcodePresent(ctx.config.barcodeAction(), vendorsPresent(), installedVendorPackages());
    }

    void hardwareChanged() {
        ctx.handler.removeCallbacks(hardwareReport);
        ctx.handler.postDelayed(hardwareReport, 200);
    }

    void report() {
        if (!ctx.isReady()) return;
        JSONObject event = ctx.message("capabilities");
        ReaderContext.put(event, "capabilities", capabilities()); ReaderContext.put(event, "features", featureArray(ctx.features.get()));
        ctx.send(event);
    }

    static JSONArray featureArray(List<String> names) {
        JSONArray array = new JSONArray();
        for (String name : names) array.put(name);
        return array;
    }

    JSONObject capabilities() {
        PackageManager packages = ctx.activity.getPackageManager();
        boolean cameraAvailable;
        try {
            cameraAvailable = cameraManager != null && cameraManager.getCameraIdList().length > 0;
        } catch (CameraAccessException | SecurityException exception) {
            // A built-in camera remains present even if the camera service cannot enumerate it.
            cameraAvailable = packages.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY);
        }
        boolean restricted = packages.isPermissionRevokedByPolicy(Manifest.permission.CAMERA, ctx.activity.getPackageName());
        DevicePolicyManager policy = ctx.activity.getSystemService(DevicePolicyManager.class);
        try {
            restricted |= policy != null && policy.getCameraDisabled(null);
        } catch (SecurityException ignored) {
            // Some managed profiles do not expose their camera policy to ordinary apps.
        }
        String permission = CameraPermissions.state(cameraAvailable, restricted,
            ctx.activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED,
            ctx.activity.shouldShowRequestPermissionRationale(Manifest.permission.CAMERA),
            ctx.activity.getSharedPreferences("camera-permission", Context.MODE_PRIVATE).getBoolean("denied", false));
        JSONObject snapshot = capabilitySnapshot(BuildConfig.VERSION_NAME, cameraAvailable, permission,
            nfc.controller.supported(), nfc.controller.available(), nfc.controller.isReading(), ctx.version() == 2);
        ReaderContext.put(snapshot, "hardware", hardware(permission));
        ReaderContext.put(snapshot, "customerDisplay", ctx.customerDisplay.get());
        JSONObject layout = ctx.layout.get();
        if (layout != null) ReaderContext.put(snapshot, "layout", layout);
        return snapshot;
    }

    private String installSalt() {
        SharedPreferences prefs = ctx.activity.getSharedPreferences("hardware", Context.MODE_PRIVATE);
        String salt = prefs.getString("salt", null);
        if (salt == null) {
            salt = java.util.UUID.randomUUID().toString();
            prefs.edit().putString("salt", salt).apply();
        }
        return salt;
    }

    List<Hardware.Vendor> vendorsPresent() {
        return Hardware.present(installedVendorPackages(), Build.MANUFACTURER, ctx.config.unverifiedScanners());
    }

    private Set<String> installedVendorPackages() {
        Set<String> found = new HashSet<>();
        PackageManager packages = ctx.activity.getPackageManager();
        for (Hardware.Vendor vendor : Hardware.VENDORS) {
            if (!vendor.verified() && !ctx.config.unverifiedScanners()) continue;
            for (String name : vendor.packages()) {
                try { packages.getPackageInfo(name, 0); found.add(name); }
                catch (PackageManager.NameNotFoundException ignored) { /* not installed */ }
            }
        }
        return found;
    }

    private JSONArray hardware(String cameraPermission) {
        List<String> facings = new ArrayList<>();
        try {
            if (cameraManager != null) {
                for (String id : cameraManager.getCameraIdList()) {
                    Integer lens = cameraManager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING);
                    facings.add(lens == null ? "external" : lens == CameraCharacteristics.LENS_FACING_FRONT ? "front"
                        : lens == CameraCharacteristics.LENS_FACING_BACK ? "back" : "external");
                }
            }
        } catch (CameraAccessException | SecurityException | IllegalArgumentException ignored) {
            // Report the cameras read so far; the camera field already covers a failed enumeration.
        }
        List<Hardware.Input> inputs = new ArrayList<>();
        Set<String> installed = installedVendorPackages();
        List<Hardware.Vendor> vendors = vendorsPresent();
        for (int id : InputDevice.getDeviceIds()) {
            InputDevice device = InputDevice.getDevice(id);
            if (device == null || (device.getSources() & InputDevice.SOURCE_KEYBOARD) != InputDevice.SOURCE_KEYBOARD
                || (device.getSources() & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD) continue;
            boolean alphabetic = device.getKeyboardType() == InputDevice.KEYBOARD_TYPE_ALPHABETIC;
            boolean external = Build.VERSION.SDK_INT >= 34 ? device.isExternal()
                : Hardware.externalBeforeApi34(device.getName(), device.getVendorId(), alphabetic, !vendors.isEmpty());
            inputs.add(new Hardware.Input(Hardware.stableId(device.getDescriptor(), installSalt()), device.getName(),
                device.getDescriptor(), true, external, device.isVirtual(), alphabetic));
        }
        List<String> usb = new ArrayList<>();
        UsbManager usbManager = ctx.activity.getSystemService(UsbManager.class);
        if (usbManager != null) {
            for (UsbDevice device : usbManager.getDeviceList().values()) {
                if (device.getDeviceClass() == 9) continue; // hubs
                String product = device.getProductName();
                usb.add(product == null ? "USB device" : product);
            }
        }
        PackageManager packages = ctx.activity.getPackageManager();
        Vibrator vibrator = ctx.activity.getSystemService(Vibrator.class);
        List<Hardware.Entry> entries = new ArrayList<>(Hardware.build(new Hardware.Snapshot(facings, cameraPermission, nfc.controller.supported(),
            nfc.controller.available(), nfc.controller.isReading(), inputs, installed, usb, bluetoothInputs(inputs),
            vibrator != null && vibrator.hasVibrator(), packages.hasSystemFeature(PackageManager.FEATURE_AUDIO_OUTPUT))));
        for (Hardware.Entry display : ctx.displayHardware.get()) if (entries.size() < Hardware.MAX_ENTRIES) entries.add(display);
        return toJson(entries);
    }

    /** Bonded Bluetooth keyboards and HID peripherals. Never asks for BLUETOOTH_CONNECT; empty when it is not granted. */
    private List<String> bluetoothInputs(List<Hardware.Input> inputs) {
        List<String> names = new ArrayList<>();
        if (Build.VERSION.SDK_INT < 31
            || ctx.activity.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) return names;
        try {
            BluetoothManager manager = ctx.activity.getSystemService(BluetoothManager.class);
            if (manager == null || manager.getAdapter() == null) return names;
            for (BluetoothDevice device : manager.getAdapter().getBondedDevices()) {
                BluetoothClass type = device.getBluetoothClass();
                if (type != null && type.getMajorDeviceClass() == BluetoothClass.Device.Major.PERIPHERAL) {
                    String name = device.getName();
                    // A bonded keyboard-class device is already listed as an input device; do not list it twice.
                    boolean listed = name != null && inputs.stream().anyMatch(input -> name.equalsIgnoreCase(input.name()));
                    if (!listed) names.add(name == null ? "Bluetooth device" : name);
                }
            }
        } catch (SecurityException ignored) {
            // Permission revoked between the check and the call: list nothing.
        }
        return names;
    }

    static JSONArray toJson(List<Hardware.Entry> entries) {
        JSONArray array = new JSONArray();
        for (Hardware.Entry entry : entries) {
            JSONObject item = new JSONObject();
            ReaderContext.put(item, "kind", entry.kind()); ReaderContext.put(item, "id", entry.id());
            if (entry.name() != null) ReaderContext.put(item, "name", entry.name());
            ReaderContext.put(item, "builtIn", entry.builtIn());
            ReaderContext.put(item, "connected", entry.connected() == null ? JSONObject.NULL : entry.connected());
            ReaderContext.put(item, "state", entry.state());
            if (entry.facing() != null) ReaderContext.put(item, "facing", entry.facing());
            if (entry.trigger() != null) ReaderContext.put(item, "trigger", entry.trigger());
            if (entry.reason() != null) ReaderContext.put(item, "reason", entry.reason());
            array.put(item);
        }
        return array;
    }

    static JSONObject capabilitySnapshot(String version, boolean cameraAvailable, String cameraPermission,
                                         boolean nfcSupported, boolean nfcAvailable, boolean nfcReading) {
        return capabilitySnapshot(version, cameraAvailable, cameraPermission, nfcSupported, nfcAvailable, nfcReading, false);
    }

    /** With tags (wire v2) formats add tag-uid and tag-sun, and continuous says tags need no tagRead. */
    static JSONObject capabilitySnapshot(String version, boolean cameraAvailable, String cameraPermission,
                                         boolean nfcSupported, boolean nfcAvailable, boolean nfcReading, boolean tags) {
        JSONObject capabilities = new JSONObject();
        ReaderContext.put(capabilities, "platform", "android");
        ReaderContext.put(capabilities, "appVersion", version.length() <= 32 ? version : version.substring(0, 32));

        JSONObject camera = new JSONObject();
        ReaderContext.put(camera, "available", cameraAvailable); ReaderContext.put(camera, "permission", cameraPermission);
        ReaderContext.put(capabilities, "camera", camera);

        JSONObject keyboard = new JSONObject();
        ReaderContext.put(keyboard, "supported", true); ReaderContext.put(keyboard, "connected", JSONObject.NULL);
        ReaderContext.put(keyboard, "connectionObservable", false); ReaderContext.put(capabilities, "keyboard", keyboard);

        JSONObject nfc = new JSONObject();
        boolean available = nfcSupported && nfcAvailable;
        ReaderContext.put(nfc, "available", available); ReaderContext.put(nfc, "reading", available && nfcReading);
        JSONArray formats = new JSONArray();
        if (nfcSupported) formats.put("wallet-vas");
        if (nfcSupported && tags) { formats.put("tag-uid"); formats.put("tag-sun"); }
        ReaderContext.put(nfc, "formats", formats);
        if (tags) ReaderContext.put(nfc, "continuous", nfcSupported);
        ReaderContext.put(capabilities, "nfc", nfc);

        JSONObject vas = new JSONObject();
        ReaderContext.put(vas, "deviceSupported", nfcSupported); ReaderContext.put(vas, "available", false);
        ReaderContext.put(vas, "reader", nfcSupported ? "android-native" : "none");
        ReaderContext.put(vas, "reason", nfcSupported ? "Backend VAS verification is unavailable."
            : "This device does not support NFC reading.");
        ReaderContext.put(capabilities, "vas", vas);

        JSONObject externalReader = new JSONObject();
        ReaderContext.put(externalReader, "mode", "keyboard"); ReaderContext.put(externalReader, "connected", JSONObject.NULL);
        ReaderContext.put(capabilities, "externalReader", externalReader);

        JSONObject customerDisplay = new JSONObject();
        ReaderContext.put(customerDisplay, "supported", false); ReaderContext.put(customerDisplay, "available", false);
        ReaderContext.put(customerDisplay, "active", false); ReaderContext.put(capabilities, "customerDisplay", customerDisplay);
        ReaderContext.put(capabilities, "haptics", true);
        return capabilities;
    }
}
