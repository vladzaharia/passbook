package im.plrs.passbook.reader;

import android.content.Context;
import android.widget.ImageView;

/** Picks the row or the stacked lockup from the width it is measured at, so rotation and split-screen need no extra pass. */
final class LockupView extends ImageView {
    private boolean row;

    LockupView(Context context) {
        super(context);
        setAdjustViewBounds(true);
        setContentDescription("PassBook Scanner");
        setImageResource(R.drawable.lockup_scanner_left);
    }

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        float density = getResources().getDisplayMetrics().density;
        float widthDp = android.view.View.MeasureSpec.getSize(widthSpec) / density;
        boolean wantRow = LockupLayout.useRow(widthDp);
        if (wantRow != row || getDrawable() == null) {
            row = wantRow;
            setImageResource(row ? R.drawable.lockup_scanner_row : R.drawable.lockup_scanner_left);
        }
        float w = row ? LockupLayout.rowWidthDp(widthDp) : 143.75f;
        float h = row ? LockupLayout.rowHeightDp(widthDp) : 49.375f;
        super.onMeasure(
                android.view.View.MeasureSpec.makeMeasureSpec((int) Math.ceil(w * density), android.view.View.MeasureSpec.EXACTLY),
                android.view.View.MeasureSpec.makeMeasureSpec((int) Math.ceil(h * density), android.view.View.MeasureSpec.EXACTLY));
    }
}
