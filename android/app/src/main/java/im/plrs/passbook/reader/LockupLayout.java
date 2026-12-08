package im.plrs.passbook.reader;

/** Which Scanner lockup a header shows, by the width it has: the row from 336 dp, else the stack. */
final class LockupLayout {
    static final float ROW_MIN_DP = 336f;
    static final float LARGE_MIN_DP = 448f;
    static final float ROW_TEXT_SP = 14f;
    static final float ROW_TEXT_LARGE_SP = 16f;
    /** The row canvas is 364 x 49 at a wordmark size of 32. */
    static final float ROW_ASPECT_W = 364f;
    static final float ROW_ASPECT_H = 49f;
    static final float ROW_BASE = 32f;

    private LockupLayout() {}

    static boolean useRow(float widthDp) {
        return widthDp >= ROW_MIN_DP;
    }

    /** Wordmark size of the row: 14, and 16 from 448 dp. */
    static float rowTextSp(float widthDp) {
        return widthDp >= LARGE_MIN_DP ? ROW_TEXT_LARGE_SP : ROW_TEXT_SP;
    }

    static float rowWidthDp(float widthDp) {
        return ROW_ASPECT_W * rowTextSp(widthDp) / ROW_BASE;
    }

    static float rowHeightDp(float widthDp) {
        return ROW_ASPECT_H * rowTextSp(widthDp) / ROW_BASE;
    }
}
