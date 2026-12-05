package im.plrs.passbook.reader;

import android.app.Activity;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The only native views over the WebView: the launch state until the first load ends, and the load-error overlay. */
final class ShellViews {
    final FrameLayout root;
    private final View launch;
    private final View error;
    private final TextView message;
    private final View.OnLongClickListener open;
    private final java.util.function.BooleanSupplier locked;

    /**
     * @param settings runs on a long press of the error overlay: the way to repoint a verifier that will not load
     * @param locked true on a locked device: the long press does nothing there (review-a10 H1)
     */
    ShellViews(Activity activity, View web, Runnable reload, Runnable settings, java.util.function.BooleanSupplier locked) {
        this.locked = locked;
        root = new FrameLayout(activity);
        root.setBackgroundColor(activity.getColor(R.color.surface));
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));

        FrameLayout launchView = new FrameLayout(activity);
        launchView.setBackgroundColor(activity.getColor(R.color.surface));
        ImageView mark = new ImageView(activity);
        mark.setImageResource(R.drawable.ic_reader);
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        int size = (int) (96 * activity.getResources().getDisplayMetrics().density);
        launchView.addView(mark, new FrameLayout.LayoutParams(size, size, Gravity.CENTER));
        launch = launchView;
        root.addView(launch, new FrameLayout.LayoutParams(-1, -1));

        LinearLayout column = new LinearLayout(activity);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER);
        column.setBackgroundColor(activity.getColor(R.color.surface));
        column.setClickable(true);
        column.setVisibility(View.GONE);
        column.setContentDescription("Verifier unavailable. Press and hold for reader settings.");
        message = new TextView(activity);
        message.setTextSize(18); message.setGravity(Gravity.CENTER); message.setTextColor(activity.getColor(R.color.on_surface));
        int pad = (int) (24 * activity.getResources().getDisplayMetrics().density);
        message.setPadding(pad, pad, pad, pad);
        Button retry = new Button(activity);
        retry.setText(R.string.reload); retry.setMinHeight((int) (48 * activity.getResources().getDisplayMetrics().density));
        retry.setOnClickListener(view -> reload.run());
        column.addView(message); column.addView(retry);
        open = view -> { if (locked.getAsBoolean()) return false; settings.run(); return true; };
        column.setOnLongClickListener(open); message.setOnLongClickListener(open); retry.setOnLongClickListener(open);
        error = column;
        root.addView(error, new FrameLayout.LayoutParams(-1, -1));
    }

    void swapWeb(View old, View next) {
        int index = root.indexOfChild(old);
        root.removeView(old);
        root.addView(next, Math.max(index, 0), new FrameLayout.LayoutParams(-1, -1));
    }

    void showLaunch() { launch.setVisibility(View.VISIBLE); error.setVisibility(View.GONE); }
    boolean launchShown() { return launch.getVisibility() == View.VISIBLE; }
    void hideLaunch() { launch.setVisibility(View.GONE); }
    void hideError() { error.setVisibility(View.GONE); }
    boolean errorShown() { return error.getVisibility() == View.VISIBLE; }

    void showError(String text) {
        message.setText(text);
        error.setContentDescription(locked.getAsBoolean() ? "Verifier unavailable."
            : "Verifier unavailable. Press and hold for reader settings.");
        error.setVisibility(View.VISIBLE);
        launch.setVisibility(View.GONE);
    }
}
