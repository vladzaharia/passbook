package im.plrs.passbook.reader;

import android.app.Activity;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The PassBook SCANNER lockup above a dialog title: the row from 336 dp of header width, else the left-aligned stack; the drawables swap with the night qualifier. */
final class LockupHeader {
    private LockupHeader() {}

    static LinearLayout create(Activity activity, String title) {
        float density = activity.getResources().getDisplayMetrics().density;
        int pad = (int) (20 * density);
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad, pad, (int) (8 * density));
        LockupView lockup = new LockupView(activity);
        lockup.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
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
