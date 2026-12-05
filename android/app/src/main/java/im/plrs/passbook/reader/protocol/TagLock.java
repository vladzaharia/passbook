package im.plrs.passbook.reader.protocol;

/** The level a verified hold allows: NONE user pages only, PASSWORD also PWD, PACK and CFG, PERMANENT also lock bits and CFGLCK. */
public enum TagLock {
    NONE, PASSWORD, PERMANENT;

    /** The level a shell applies: the hold's verdict when the page asked for a lock, else NONE (a flag only narrows). */
    public static TagLock effective(boolean pageLock, TagLock verdict) { return pageLock ? verdict : NONE; }

    public static TagLock of(String name) {
        return switch (name == null ? "" : name) { case "password" -> PASSWORD; case "permanent" -> PERMANENT; default -> NONE; };
    }
}
