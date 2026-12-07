package im.plrs.passbook.reader;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.text.InputType;
import android.view.Gravity;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class SettingsDialog {
    public interface Saved { void accept(ReaderConfig config); }
    private SettingsDialog() {}
    public static void show(Activity activity, ReaderConfig config, Saved saved, Runnable closed) {
        LinearLayout fields = new LinearLayout(activity);
        fields.setOrientation(LinearLayout.VERTICAL);
        int padding = (int) (20 * activity.getResources().getDisplayMetrics().density);
        fields.setPadding(padding, padding, padding, padding);
        EditText url = field(activity, fields, "Verifier HTTPS URL (empty for diagnostics)", config.verifierUrl(), false);
        url.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        EditText ids = field(activity, fields, "Pass Type IDs (one per line)", String.join("\n", config.passTypeIds()), true);
        EditText action = field(activity, fields, "Scanner broadcast action (optional)", config.barcodeAction(), false);
        EditText extra = field(activity, fields, "Scanner text extra", config.barcodeExtra(), false);
        CheckBox engines = checkbox(activity, fields, "Unverified scan engines (Honeywell, Urovo, Newland, Datalogic)",
            config.unverifiedScanners());
        TextView error = new TextView(activity);
        error.setTextColor(0xffb3261e);
        fields.addView(error);
        LinearLayout legal = new LinearLayout(activity);
        legal.setOrientation(LinearLayout.HORIZONTAL);
        legal.addView(link(activity, "Terms", "https://passbook.mobile/terms"));
        legal.addView(link(activity, "Privacy", "https://passbook.mobile/privacy"));
        fields.addView(legal);
        ScrollView scroll = new ScrollView(activity);
        scroll.addView(fields);
        AlertDialog dialog = new AlertDialog.Builder(activity).setCustomTitle(LockupHeader.create(activity, "Reader settings"))
            .setView(scroll).setNegativeButton("Cancel", null).setNeutralButton("Licenses", null).setPositiveButton("Save", null).create();
        dialog.setOnShowListener(ignored -> {
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(button -> showLicenses(activity));
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(button -> {
            try {
                ReaderConfig next = new ReaderConfig(url.getText().toString(), ReaderConfig.parseIds(ids.getText().toString()),
                    action.getText().toString().trim(), extra.getText().toString().trim(), engines.isChecked());
                if (!VerifierOriginPolicy.allows(BuildConfig.DEBUG, next.verifierUrl(), ManagedConfig.allowedOrigins(activity))) {
                    throw new IllegalArgumentException("Use a PassBook verifier URL.");
                }
                if (next.origin().equals(config.origin())) { commit(activity, next, saved, dialog); return; }
                // A new origin gets this device's pairing and sign-in only if the person confirms it by name.
                new AlertDialog.Builder(activity).setTitle("Switch verifier?")
                    .setMessage("Open " + next.origin() + " in this reader. Pairing and sign-in on this device are cleared.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Switch", (confirm, which) -> commit(activity, next, saved, dialog)).show();
            } catch (IllegalArgumentException exception) { error.setText(exception.getMessage()); }
        });
        });
        dialog.setOnDismissListener(ignored -> closed.run());
        SecureWindow.protect(dialog.getWindow());
        dialog.show();
    }

    private static void showLicenses(Activity activity) {
        TextView text = new TextView(activity);
        int padding = (int) (20 * activity.getResources().getDisplayMetrics().density);
        text.setPadding(padding, padding, padding, padding);
        text.setTextIsSelectable(true);
        String notices = asset(activity, "NOTICE.txt") + "\n\n" + asset(activity, "kormax-LICENSE.txt");
        text.setText(notices);
        ScrollView scroll = new ScrollView(activity);
        scroll.addView(text);
        new AlertDialog.Builder(activity).setCustomTitle(LockupHeader.create(activity, "Licenses")).setView(scroll).setPositiveButton("Close", null).show();
    }

    private static String asset(Activity activity, String name) {
        try (InputStream in = activity.getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException exception) { return name + " unavailable"; }
    }

    private static TextView link(Activity activity, String label, String url) {
        TextView view = new TextView(activity);
        view.setText(label);
        view.setTextColor(view.getLinkTextColors());
        view.setGravity(Gravity.CENTER_VERTICAL);
        view.setMinHeight((int) (48 * activity.getResources().getDisplayMetrics().density));
        view.setPadding(0, 0, (int) (24 * activity.getResources().getDisplayMetrics().density), 0);
        view.setContentDescription(label);
        view.setOnClickListener(ignored -> {
            try { activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
            catch (android.content.ActivityNotFoundException exception) { view.setEnabled(false); }
        });
        return view;
    }

    private static void commit(Activity activity, ReaderConfig next, Saved saved, AlertDialog dialog) {
        next.save(activity);
        saved.accept(next);
        dialog.dismiss();
    }

    private static CheckBox checkbox(Activity activity, LinearLayout parent, String label, boolean checked) {
        CheckBox box = new CheckBox(activity);
        box.setText(label);
        box.setChecked(checked);
        box.setMinHeight((int) (48 * activity.getResources().getDisplayMetrics().density));
        parent.addView(box);
        return box;
    }

    private static EditText field(Activity activity, LinearLayout parent, String label, String value, boolean multiline) {
        TextView caption = new TextView(activity);
        caption.setText(label);
        parent.addView(caption);
        EditText input = new EditText(activity);
        input.setText(value);
        input.setContentDescription(label);
        input.setSingleLine(!multiline);
        input.setInputType(InputType.TYPE_CLASS_TEXT | (multiline ? InputType.TYPE_TEXT_FLAG_MULTI_LINE : 0));
        input.setMinHeight((int) (48 * activity.getResources().getDisplayMetrics().density));
        parent.addView(input);
        return input;
    }
}
