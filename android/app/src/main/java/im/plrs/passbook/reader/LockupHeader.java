package im.plrs.passbook.reader;

import android.app.Activity;
import android.view.Gravity;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The PassBook / SCANNER left-aligned stacked lockup above a dialog title; the drawable swaps with the night qualifier. */
final class LockupHeader {
    private LockupHeader() {}

    static LinearLayout create(Activity activity, String title) {
        float density = activity.getResources().getDisplayMetrics().density;
        int pad = (int) (20 * density);
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad, pad, (int) (8 * density));
        ImageView lockup = new ImageView(activity);
        lockup.setImageResource(R.drawable.lockup_scanner_left);
        lockup.setAdjustViewBounds(true);
        lockup.setContentDescription("PassBook Scanner");
        lockup.setLayoutParams(new LinearLayout.LayoutParams((int) (143.75f * density), (int) (49.4f * density)));
        box.addView(lockup);
        TextView heading = new TextView(activity);
        heading.setText(title);
        heading.setTextAppearance(android.R.style.TextAppearance_Material_Title);
        heading.setGravity(Gravity.START);
        heading.setPadding(0, (int) (12 * density), 0, 0);
        box.addView(heading);
        return box;
    }
}
