package im.plrs.passbook.reader;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.webkit.PermissionRequest;
import java.util.Arrays;

/** The page's camera permission: trusted origin only, video only, granted once the activity is back in the foreground. */
final class CameraHandler implements BridgeHandler {
    private final ReaderContext ctx;
    private final CameraPermissions permissions = new CameraPermissions();

    CameraHandler(ReaderContext ctx) { this.ctx = ctx; }

    @Override public void onResume() { permissions.resume(); }
    @Override public void onPause() { permissions.pause(); }
    @Override public void onReset() { permissions.cancel(); }
    @Override public void onDestroy() { permissions.cancel(); }

    void request(PermissionRequest request) {
        if (!ctx.foreground || !ctx.web.trusted(ctx.web.view.getUrl())
            || !Arrays.equals(request.getResources(), new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE})) {
            request.deny(); return;
        }
        boolean allowed = ctx.activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        permissions.request(new CameraPermissions.Request() {
            public Object token() { return request; }
            public boolean trusted() {
                return ctx.web.trusted(request.getOrigin().toString()) && ctx.web.trusted(ctx.web.view.getUrl());
            }
            public void grant() { request.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE}); }
            public void deny() { request.deny(); }
        }, allowed);
        if (!allowed) ctx.activity.requestPermissions(new String[] {Manifest.permission.CAMERA}, 10);
    }

    void cancel(PermissionRequest request) { permissions.cancel(request); }

    @Override public void onRequestPermissionsResult(int request, String[] names, int[] grants) {
        if (request != 10) return;
        boolean granted = grants.length == 1 && grants[0] == PackageManager.PERMISSION_GRANTED;
        if (grants.length == 1) ctx.activity.getSharedPreferences("camera-permission", Context.MODE_PRIVATE).edit()
            .putBoolean("denied", !granted).apply();
        permissions.result(granted);
        ctx.report.run();
    }
}
