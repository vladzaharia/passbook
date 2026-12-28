package im.plrs.passbook.reader;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Handler;
import android.os.SystemClock;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;
import im.plrs.passbook.reader.protocol.Ccid;
import im.plrs.passbook.reader.protocol.CcidSlot;
import im.plrs.passbook.reader.protocol.ReaderArms;
import im.plrs.passbook.reader.protocol.ReaderCard;
import im.plrs.passbook.reader.protocol.ReaderModel;
import im.plrs.passbook.reader.protocol.ReaderShutdown;
import java.io.IOException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * ACS readers on USB over CCID: enumeration, the permission prompt, one IO thread and one monitor thread per reader.
 * All reader state changes on the main thread; the IO thread is the only caller of a reader's slot. Card logic and the
 * allow-list live in {@link ReaderCard}. APDUs, responses and serials are never logged.
 */
final class UsbReaders {
    interface Sink {
        /** The list or a state changed: send {@code readers}. */
        void readers();
        void card(String reader, String session, String atr);
        void cardGone(String reader, String session);
        void apdu(String id, String session, List<String> responses, boolean refused, String code);
        /** The hold check for armed holds (A11); null refuses every one. */
        default ReaderCard.Holds holds() { return null; }
        default void hold(String reader, String session, String intent, String lock, long expiresAt) {}
        default void holdFailed(String reader, String session, String code) {}
        default void apduExpired(String id, String session, List<String> responses) { apdu(id, session, responses, true, null); }
    }

    /** The slot a card sits in: all ACS readers here have one contactless slot. */
    private static final int SLOT = 0;
    private static final int SMART_CARD_CLASS = 0x0B;
    private static final String PERMISSION = "im.plrs.passbook.USB_READER_PERMISSION";
    /** A card still on the reader within this long of a reconnect is the one already read (4.6). */
    private static final long RECONNECT_DEDUPE_MS = 2_000;
    private static final int MONITOR_MS = 250;
    private static final int TRANSFER_MS = 3_000;

    private final Context context;
    private final UsbManager usb;
    private final Handler main;
    private final Sink sink;
    private final ReaderArms arms;
    private final byte[] salt;
    /** Insertion order: the oldest disconnected entry goes first when the list is full. */
    private final Map<String, Reader> readers = new LinkedHashMap<>();
    private final Set<String> asked = new HashSet<>();
    private final Set<String> forgotten = new HashSet<>();
    private boolean registered;

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent intent) {
            UsbDevice device = IntentCompat.getParcelableExtra(intent, UsbManager.EXTRA_DEVICE, UsbDevice.class);
            String action = intent.getAction();
            if (device == null || !isReader(device)) return;
            if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(action)) attach(device);
            else if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(action)) detach(device.getDeviceName());
            else if (PERMISSION.equals(action)) {
                if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) attach(device);
                else changed();
            }
        }
    };

    UsbReaders(Context context, Handler main, Sink sink, ReaderArms arms) {
        this.context = context; this.main = main; this.sink = sink; this.arms = arms;
        usb = context.getSystemService(UsbManager.class);
        salt = installSalt(context);
    }

    boolean available() { return usb != null; }

    private static byte[] installSalt(Context context) {
        SharedPreferences prefs = context.getSharedPreferences("reader_usb", Context.MODE_PRIVATE);
        String stored = prefs.getString("salt", null);
        if (stored != null) return Base64.decode(stored, Base64.NO_WRAP);
        byte[] fresh = new byte[16];
        new SecureRandom().nextBytes(fresh);
        prefs.edit().putString("salt", Base64.encodeToString(fresh, Base64.NO_WRAP)).apply();
        return fresh;
    }

    private static boolean isReader(UsbDevice device) { return device.getVendorId() == ReaderModel.ACS_VENDOR_ID; }

    // Lifecycle, main thread.

    void resume() {
        if (usb == null || registered) return;
        IntentFilter filter = new IntentFilter(UsbManager.ACTION_USB_DEVICE_ATTACHED);
        filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        filter.addAction(PERMISSION);
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        registered = true;
        sync();
    }

    /** Reader access belongs to the resumed activity: the connections close, the entries stay as disconnected. */
    void pause() {
        if (!registered) return;
        context.unregisterReceiver(receiver);
        registered = false;
        for (Reader reader : new ArrayList<>(readers.values())) reader.close();
        readers.values().removeIf(r -> r.device == null && r.memoryAtr == null);
    }

    void destroy() { pause(); }

    /** The page is gone: sessions end quietly and the arms reset. */
    void cancelSessions() {
        arms.reset();
        for (Reader reader : readers.values()) reader.submit(() -> { if (reader.card != null) reader.card.cancel(); });
    }

    private void sync() {
        for (UsbDevice device : usb.getDeviceList().values()) if (isReader(device)) attach(device);
        sink.readers();
    }

    // Ops, main thread.

    Reader find(String id) {
        for (Reader reader : readers.values()) if (reader.id.equals(id)) return reader;
        return null;
    }

    List<Reader> list() { return new ArrayList<>(readers.values()); }

    void forget(Reader reader) {
        if (reader.device != null) forgotten.add(reader.device.getDeviceName());
        arms.forget(reader.id);
        reader.close();
        readers.values().remove(reader);
        sink.readers();
    }

    // Attach and detach, main thread.

    private void attach(UsbDevice device) {
        String name = device.getDeviceName();
        if (forgotten.contains(name)) return;
        Reader known = readers.get(name);
        if (known != null && known.device != null && known.connection != null) return;
        if (!usb.hasPermission(device)) {
            Reader waiting = known != null ? known : add(new Reader(name, provisionalId(name), device));
            if (waiting == null) return;
            waiting.state = "needs-permission";
            if (asked.add(name)) request(device);
            changed();
            return;
        }
        asked.remove(name);
        open(device, known);
    }

    private String provisionalId(String name) { return ReaderModel.readerId(salt, "device:" + name); }

    private Reader add(Reader reader) {
        if (readers.size() >= 4) {
            Iterator<Reader> oldest = readers.values().iterator();
            boolean freed = false;
            while (oldest.hasNext()) {
                Reader candidate = oldest.next();
                if (candidate.device == null) { oldest.remove(); freed = true; break; }
            }
            if (!freed) return null;
        }
        readers.put(reader.key, reader);
        return reader;
    }

    private void request(UsbDevice device) {
        Intent grant = new Intent(PERMISSION).setPackage(context.getPackageName());
        usb.requestPermission(device, PendingIntent.getBroadcast(context, 0, grant, PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }

    private void open(UsbDevice device, Reader provisional) {
        // The product name is readable only once permission is granted, so this is the first place to refuse a contact reader or token.
        String product;
        try { product = device.getProductName(); }
        catch (SecurityException noPermission) { product = null; }
        if (!ReaderModel.isKnownProduct(product)) {
            if (provisional != null) readers.values().remove(provisional);
            forgotten.add(device.getDeviceName());
            changed();
            return;
        }
        String serial;
        try { serial = device.getSerialNumber(); }
        catch (SecurityException noPermission) { serial = null; }
        String id = ReaderModel.readerId(salt, serial != null && !serial.isEmpty() ? serial : "device:" + device.getDeviceName());
        Reader ghost = find(id);
        Reader reader = ghost != null ? ghost : provisional;
        if (provisional != null && provisional != ghost) readers.values().remove(provisional);
        if (reader == null) reader = add(new Reader(device.getDeviceName(), id, device));
        if (reader == null) return;
        readers.values().remove(reader);
        reader.rebind(device, id, serial);
        readers.put(device.getDeviceName(), reader);
        UsbDeviceConnection connection = usb.openDevice(device);
        if (connection == null || !reader.claim(device, connection)) {
            if (connection != null) connection.close();
            reader.state = "error"; reader.code = "READER_NOT_FOUND";
            changed();
            return;
        }
        reader.state = "connecting"; reader.code = null;
        reader.start(device);
        changed();
    }

    private void detach(String name) {
        forgotten.remove(name);
        asked.remove(name);
        Reader reader = readers.get(name);
        if (reader != null) { arms.forget(reader.id); reader.close(); }
        changed();
    }

    private void changed() { sink.readers(); }

    /** One reader: its connection, endpoints, IO thread and card. */
    final class Reader implements ReaderCard.Out {
        final String key;
        String id;
        String model = "ccid";
        String label;
        String firmware;
        boolean passThrough;
        String state = "connecting";
        String code;
        UsbDevice device;
        private UsbDeviceConnection connection;
        private UsbInterface iface;
        private UsbEndpoint in, out, interrupt;
        private ExecutorService io;
        private Thread monitor;
        private volatile boolean stopped;
        private volatile ReaderCard card;
        private String serial;
        /** What a reconnect compares against: the last card this reader read, and when it went away. */
        String memoryAtr;
        private long goneAt;
        private final Runnable expiry = () -> submit(() -> { ReaderCard current = card; if (current != null) current.expire(); });

        Reader(String key, String id, UsbDevice device) { this.key = key; this.id = id; this.device = device; }

        void rebind(UsbDevice next, String nextId, String nextSerial) { device = next; id = nextId; serial = nextSerial; stopped = false; }

        /** The state the page sees. */
        String shownState() {
            if (device == null) return "disconnected";
            ReaderCard current = card;
            if (current != null && current.open()) return "card";
            return state;
        }

        boolean claim(UsbDevice next, UsbDeviceConnection opened) {
            for (int i = 0; i < next.getInterfaceCount(); i++) {
                UsbInterface candidate = next.getInterface(i);
                if (candidate.getInterfaceClass() != SMART_CARD_CLASS) continue;
                UsbEndpoint bulkIn = null, bulkOut = null, intr = null;
                for (int e = 0; e < candidate.getEndpointCount(); e++) {
                    UsbEndpoint endpoint = candidate.getEndpoint(e);
                    boolean inbound = endpoint.getDirection() == UsbConstants.USB_DIR_IN;
                    if (endpoint.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) { if (inbound) bulkIn = endpoint; else bulkOut = endpoint; }
                    else if (endpoint.getType() == UsbConstants.USB_ENDPOINT_XFER_INT && inbound) intr = endpoint;
                }
                if (bulkIn == null || bulkOut == null || !opened.claimInterface(candidate, true)) continue;
                connection = opened; iface = candidate; in = bulkIn; out = bulkOut; interrupt = intr;
                return true;
            }
            return false;
        }

        /** The IO thread reads the firmware and builds the card; the monitor starts once the main thread has the result. */
        void start(UsbDevice started) {
            io = Executors.newSingleThreadExecutor();
            stopped = false;
            UsbDeviceConnection link = connection;
            submit(() -> {
                CcidSlot link0 = new CcidSlot(new CcidSlot.Pipe() {
                    @Override public void write(byte[] message) throws IOException {
                        if (link.bulkTransfer(out, message, message.length, TRANSFER_MS) != message.length) throw new IOException("write");
                    }
                    @Override public byte[] read(int timeoutMs) {
                        byte[] buffer = new byte[Math.max(in.getMaxPacketSize(), 64) * 4];
                        int n = link.bulkTransfer(in, buffer, buffer.length, timeoutMs);
                        return n > 0 ? Arrays.copyOf(buffer, n) : new byte[0];
                    }
                }, SLOT);
                slot = link0;
                String product = started.getProductName();
                String kind = ReaderModel.model(product);
                String version = null;
                try { version = ReaderModel.firmware(link0.escape(ReaderModel.FIRMWARE_ESCAPE)); }
                catch (IOException unanswered) { /* a reader that does not answer the escape still reads; pass-through stays off */ }
                String fw = version;
                boolean pass = ReaderModel.passThrough(kind, fw);
                ReaderCard made = new ReaderCard(id, link0, this, SystemClock::elapsedRealtime, () -> UUID.randomUUID().toString(), arms, pass);
                made.holds(sink.holds());
                main.post(() -> ready(made, kind, fw, pass));
            });
        }

        private void ready(ReaderCard made, String kind, String fw, boolean pass) {
            if (stopped || device == null) return;
            model = kind; firmware = fw; passThrough = pass; label = ReaderModel.label(kind, serial);
            long gap = SystemClock.elapsedRealtime() - goneAt;
            if (memoryAtr != null && gap <= RECONNECT_DEDUPE_MS) made.skipRecent(memoryAtr, SystemClock.elapsedRealtime() + RECONNECT_DEDUPE_MS);
            memoryAtr = null;
            card = made; state = "ready";
            changed();
            Thread watcher = new Thread(() -> watch(made), "reader-monitor");
            watcher.setDaemon(true);
            monitor = watcher;
            watcher.start();
            submit(this::poll);
        }

        private void poll() {
            ReaderCard current = card;
            CcidSlot status = slot;
            if (current == null || status == null) return;
            try { current.poll(status.present()); }
            catch (IOException unreadable) { /* a dead link ends with the detach broadcast */ }
        }

        private volatile CcidSlot slot;

        private void watch(ReaderCard watched) {
            byte[] buffer = new byte[16];
            int idle = 0;
            while (!stopped && card == watched) {
                long began = SystemClock.elapsedRealtime();
                UsbDeviceConnection link = connection;
                UsbEndpoint endpoint = interrupt;
                int n = link == null || endpoint == null ? -1 : link.bulkTransfer(endpoint, buffer, buffer.length, MONITOR_MS);
                if (stopped) return;
                if (n > 0) {
                    Ccid.SlotChange change = Ccid.parseSlotChange(Arrays.copyOf(buffer, n), SLOT);
                    if (change != null && change.changed()) { submit(() -> watched.slotChange(change.present())); idle = 0; continue; }
                }
                if (SystemClock.elapsedRealtime() - began < MONITOR_MS / 2) {
                    try { Thread.sleep(MONITOR_MS / 2); } catch (InterruptedException interrupted) { return; }
                }
                if (++idle >= 4 || endpoint == null) { idle = 0; submit(this::poll); }
            }
        }

        void submit(Runnable work) {
            ExecutorService executor = io;
            if (executor == null) return;
            try { executor.execute(work); }
            catch (RejectedExecutionException closed) { /* the reader was closed; its work is moot */ }
        }

        void close() {
            if (device == null && connection == null) return;
            stopped = true;
            ReaderCard current = card;
            card = null;
            if (current != null) { memoryAtr = current.lastAtr(); goneAt = SystemClock.elapsedRealtime(); current.detach(); }
            main.removeCallbacks(expiry);
            ExecutorService executor = io;
            io = null;
            Thread watcher = monitor;
            monitor = null;
            UsbDeviceConnection link = connection;
            UsbInterface claimed = iface;
            connection = null; interrupt = null;
            if (link != null) {
                // A transfer in flight must end before the native connection goes: wait for both threads off the main thread.
                Thread closer = new Thread(() -> {
                    ReaderShutdown.awaitIdle(executor, watcher, ReaderShutdown.boundMs(TRANSFER_MS, MONITOR_MS));
                    if (claimed != null) link.releaseInterface(claimed);
                    link.close();
                }, "reader-close");
                closer.setDaemon(true);
                closer.start();
            } else ReaderShutdown.awaitIdle(executor, watcher, 0);
            device = null; state = "disconnected";
        }

        // ReaderCard.Out: called on the IO thread, so each one hops to main.

        @Override public void card(String session, String atr) { main.post(() -> sink.card(id, session, atr)); }
        @Override public void cardGone(String session) { main.post(() -> sink.cardGone(id, session)); }
        @Override public void apdu(String reqId, String session, List<String> responses, boolean refused, String failure) {
            main.post(() -> sink.apdu(reqId, session, responses, refused, failure));
        }
        @Override public void hold(String session, String intent, String lock, long expiresAt) { main.post(() -> sink.hold(id, session, intent, lock, expiresAt)); }
        @Override public void holdFailed(String session, String code) { main.post(() -> sink.holdFailed(id, session, code)); }
        @Override public void apduExpired(String reqId, String session, List<String> responses) { main.post(() -> sink.apduExpired(reqId, session, responses)); }
        @Override public void changed() { main.post(UsbReaders.this::changed); }
        @Override public void deadline(long atMs) {
            main.post(() -> {
                main.removeCallbacks(expiry);
                if (atMs >= 0) main.postDelayed(expiry, Math.max(0, atMs - SystemClock.elapsedRealtime()) + 1);
            });
        }

        ReaderCard card() { return card; }
    }
}
