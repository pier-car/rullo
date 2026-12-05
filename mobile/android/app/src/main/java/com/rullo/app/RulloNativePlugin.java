package com.rullo.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Parte nativa di Rullo:
 *  - ponte verso l'orologio: il telefono si presenta come sensore Bluetooth (potenza, cadenza, velocità);
 *  - schermo sempre acceso, salvataggio e condivisione dei file, stampa del report in PDF, voce di sistema.
 * Ogni callback Bluetooth è protetta: un'eccezione lì dentro non deve mai chiudere l'app.
 */
@CapacitorPlugin(
    name = "RulloNative",
    permissions = {
        @Permission(alias = "bridge", strings = { Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE })
    }
)
@SuppressLint("MissingPermission")
public class RulloNativePlugin extends Plugin {
    private static final String PREFS = "rullo_native";
    private static final String BRIDGE_NAME = "Rullo";

    private static UUID u16(int id) { return UUID.fromString(String.format(Locale.ROOT, "0000%04x-0000-1000-8000-00805f9b34fb", id)); }
    private static final UUID CPS = u16(0x1818), CPS_MEAS = u16(0x2A63), CPS_FEAT = u16(0x2A65);
    private static final UUID CSC = u16(0x1816), CSC_MEAS = u16(0x2A5B), CSC_FEAT = u16(0x2A5C);
    private static final UUID LOCATION = u16(0x2A5D), CCCD = u16(0x2902);

    private final Handler main = new Handler(Looper.getMainLooper());

    /* ------------------------------------------------------------------ ponte verso l'orologio */
    private BluetoothManager btManager;
    private BluetoothAdapter adapter;
    private BluetoothGattServer server;
    private BluetoothLeAdvertiser advertiser;
    private BluetoothGattCharacteristic cpsMeas, cscMeas;
    private final ArrayDeque<BluetoothGattService> toAdd = new ArrayDeque<>();
    private final Map<String, BluetoothDevice> clients = new java.util.concurrent.ConcurrentHashMap<>();   // le callback Bluetooth arrivano da altri thread
    private final Set<String> subs = java.util.Collections.newSetFromMap(new java.util.concurrent.ConcurrentHashMap<String, Boolean>());        // "indirizzo|uuid della caratteristica"
    private final SensorState sensor = new SensorState();
    private volatile int livePower; private volatile double liveCad, liveSpeed; private volatile long liveAt;
    private long lastTick;
    private boolean bridgeOn, advertising;
    private String bridgeError;
    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            if (!bridgeOn) return;
            try { tickBridge(); } catch (Exception ignored) { }
            main.postDelayed(this, 1000);
        }
    };

    private void tickBridge() {
        long now = SystemClock.elapsedRealtime();
        double dt = lastTick == 0 ? 1 : (now - lastTick) / 1000.0;
        lastTick = now;
        boolean fresh = now - liveAt < 5000;   // niente dati da 5 secondi: si manda zero, non l'ultimo valore
        sensor.advance(dt, fresh ? livePower : 0, fresh ? liveCad : 0, fresh ? liveSpeed : 0);
        if (cpsMeas != null) send(cpsMeas, sensor.powerMeasurement());
        if (cscMeas != null) send(cscMeas, sensor.cscMeasurement());
    }

    private void send(BluetoothGattCharacteristic ch, byte[] value) {
        if (server == null) return;
        for (Map.Entry<String, BluetoothDevice> e : new ArrayList<>(clients.entrySet())) {
            if (!subs.contains(e.getKey() + "|" + ch.getUuid())) continue;
            try {
                if (Build.VERSION.SDK_INT >= 33) server.notifyCharacteristicChanged(e.getValue(), ch, false, value);
                else { ch.setValue(value); server.notifyCharacteristicChanged(e.getValue(), ch, false); }
            } catch (Exception ignored) { }
        }
    }

    private JSObject bridgeState() {
        JSObject o = new JSObject();
        o.put("running", bridgeOn);
        o.put("advertising", advertising);
        o.put("clients", clients.size());
        o.put("listening", subs.size());
        o.put("name", BRIDGE_NAME);
        if (bridgeError != null) o.put("error", bridgeError);
        return o;
    }
    private void emitState() { try { notifyListeners("bridgeState", bridgeState()); } catch (Exception ignored) { } }

    private boolean needsBridgePermission() {
        return Build.VERSION.SDK_INT >= 31 && getPermissionState("bridge") != PermissionState.GRANTED;
    }

    @PluginMethod
    public void bridgeStart(PluginCall call) {
        if (needsBridgePermission()) { requestPermissionForAlias("bridge", call, "bridgePermissionDone"); return; }
        doBridgeStart(call);
    }

    @PermissionCallback
    private void bridgePermissionDone(PluginCall call) {
        if (needsBridgePermission()) { call.reject("permission: Bluetooth non autorizzato"); return; }
        doBridgeStart(call);
    }

    private void doBridgeStart(PluginCall call) {
        try {
            if (bridgeOn) { call.resolve(bridgeState()); return; }
            btManager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
            adapter = btManager == null ? null : btManager.getAdapter();
            if (adapter == null) { call.reject("Questo telefono non ha il Bluetooth"); return; }
            if (!adapter.isEnabled()) { call.reject("Il Bluetooth è spento"); return; }
            advertiser = adapter.getBluetoothLeAdvertiser();
            if (advertiser == null) { call.reject("Questo telefono non può farsi vedere come sensore Bluetooth"); return; }
            bridgeError = null; clients.clear(); subs.clear(); toAdd.clear(); lastTick = 0;
            server = btManager.openGattServer(getContext(), serverCallback);
            if (server == null) { call.reject("Il Bluetooth non ha aperto il servizio"); return; }
            applyName();
            buildServices();
            bridgeOn = true;
            addNextService();
            main.postDelayed(ticker, 1000);
            call.resolve(bridgeState());
        } catch (Exception e) {
            stopBridgeInternal();
            call.reject("Ponte non avviato: " + e.getClass().getSimpleName() + " " + (e.getMessage() == null ? "" : e.getMessage()));
        }
    }

    /** Il telefono si fa vedere come «Rullo» finché il ponte è acceso; il nome vero si ripristina allo spegnimento. */
    private void applyName() {
        try {
            SharedPreferences p = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String cur = adapter.getName(), saved = p.getString("origName", null);
            if (saved == null || !BRIDGE_NAME.equals(cur)) p.edit().putString("origName", cur).apply();
            if (!BRIDGE_NAME.equals(cur)) adapter.setName(BRIDGE_NAME);
        } catch (Exception ignored) { }
    }
    private void restoreName() {
        try {
            SharedPreferences p = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String saved = p.getString("origName", null);
            if (adapter != null && saved != null && BRIDGE_NAME.equals(adapter.getName())) adapter.setName(saved);
            p.edit().remove("origName").apply();
        } catch (Exception ignored) { }
    }

    private BluetoothGattCharacteristic ch(UUID id, int props, int perms) { return new BluetoothGattCharacteristic(id, props, perms); }
    private void buildServices() {
        BluetoothGattService cps = new BluetoothGattService(CPS, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        cpsMeas = ch(CPS_MEAS, BluetoothGattCharacteristic.PROPERTY_NOTIFY, 0);
        cpsMeas.addDescriptor(new BluetoothGattDescriptor(CCCD, BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE));
        cps.addCharacteristic(cpsMeas);
        cps.addCharacteristic(ch(CPS_FEAT, BluetoothGattCharacteristic.PROPERTY_READ, BluetoothGattCharacteristic.PERMISSION_READ));
        cps.addCharacteristic(ch(LOCATION, BluetoothGattCharacteristic.PROPERTY_READ, BluetoothGattCharacteristic.PERMISSION_READ));
        BluetoothGattService csc = new BluetoothGattService(CSC, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        cscMeas = ch(CSC_MEAS, BluetoothGattCharacteristic.PROPERTY_NOTIFY, 0);
        cscMeas.addDescriptor(new BluetoothGattDescriptor(CCCD, BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE));
        csc.addCharacteristic(cscMeas);
        csc.addCharacteristic(ch(CSC_FEAT, BluetoothGattCharacteristic.PROPERTY_READ, BluetoothGattCharacteristic.PERMISSION_READ));
        csc.addCharacteristic(ch(LOCATION, BluetoothGattCharacteristic.PROPERTY_READ, BluetoothGattCharacteristic.PERMISSION_READ));
        toAdd.add(cps); toAdd.add(csc);
    }

    // I servizi si aggiungono uno alla volta: il successivo parte quando il sistema conferma il precedente.
    private void addNextService() {
        BluetoothGattService s = toAdd.poll();
        if (s == null) { startAdvertising(); return; }
        try { if (!server.addService(s)) fail("Servizio Bluetooth non aggiunto"); } catch (Exception e) { fail("Servizio Bluetooth: " + e.getMessage()); }
    }

    private void startAdvertising() {
        if (!bridgeOn || advertiser == null) return;
        try {
            AdvertiseSettings st = new AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY).setConnectable(true).setTimeout(0)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH).build();
            AdvertiseData data = new AdvertiseData.Builder().setIncludeDeviceName(false).setIncludeTxPowerLevel(false)
                .addServiceUuid(new ParcelUuid(CPS)).addServiceUuid(new ParcelUuid(CSC)).build();
            AdvertiseData scan = new AdvertiseData.Builder().setIncludeDeviceName(true).build();
            advertiser.stopAdvertising(advCallback);
            advertiser.startAdvertising(st, data, scan, advCallback);
        } catch (Exception e) { fail("Annuncio Bluetooth: " + e.getMessage()); }
    }

    private final AdvertiseCallback advCallback = new AdvertiseCallback() {
        @Override public void onStartSuccess(AdvertiseSettings settingsInEffect) { advertising = true; bridgeError = null; emitState(); }
        @Override public void onStartFailure(int errorCode) {
            advertising = false;
            bridgeError = errorCode == ADVERTISE_FAILED_TOO_MANY_ADVERTISERS ? "Troppi dispositivi stanno già trasmettendo: chiudi altre app Bluetooth"
                : errorCode == ADVERTISE_FAILED_FEATURE_UNSUPPORTED ? "Questo telefono non supporta la trasmissione Bluetooth" : "Trasmissione non partita (codice " + errorCode + ")";
            emitState();
        }
    };

    private void fail(String msg) { bridgeError = msg; emitState(); }

    private final BluetoothGattServerCallback serverCallback = new BluetoothGattServerCallback() {
        @Override public void onServiceAdded(int status, BluetoothGattService service) {
            try {
                if (status != BluetoothGatt.GATT_SUCCESS) { fail("Servizio Bluetooth rifiutato (" + status + ")"); return; }
                main.post(RulloNativePlugin.this::addNextService);
            } catch (Exception ignored) { }
        }
        @Override public void onConnectionStateChange(BluetoothDevice device, int status, int newState) {
            try {
                String a = device.getAddress();
                if (newState == BluetoothProfile.STATE_CONNECTED) clients.put(a, device);
                else {
                    clients.remove(a);
                    for (java.util.Iterator<String> it = subs.iterator(); it.hasNext(); ) if (it.next().startsWith(a + "|")) it.remove();
                }
                emitState();
                // alcuni telefoni smettono di annunciarsi dopo il primo collegamento: si riparte, così anche un secondo apparecchio può vederci
                main.postDelayed(RulloNativePlugin.this::startAdvertising, 300);
            } catch (Exception ignored) { }
        }
        @Override public void onCharacteristicReadRequest(BluetoothDevice device, int requestId, int offset, BluetoothGattCharacteristic c) {
            try {
                UUID id = c.getUuid(); byte[] v;
                if (CPS_FEAT.equals(id)) v = SensorState.powerFeature();
                else if (CSC_FEAT.equals(id)) v = SensorState.cscFeature();
                else if (LOCATION.equals(id)) v = SensorState.location();
                else if (CPS_MEAS.equals(id)) v = sensor.powerMeasurement();
                else if (CSC_MEAS.equals(id)) v = sensor.cscMeasurement();
                else { server.sendResponse(device, requestId, BluetoothGatt.GATT_READ_NOT_PERMITTED, offset, null); return; }
                if (offset > v.length) { server.sendResponse(device, requestId, BluetoothGatt.GATT_INVALID_OFFSET, offset, null); return; }
                byte[] part = new byte[v.length - offset]; System.arraycopy(v, offset, part, 0, part.length);
                server.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, part);
            } catch (Exception ignored) { }
        }
        @Override public void onDescriptorReadRequest(BluetoothDevice device, int requestId, int offset, BluetoothGattDescriptor d) {
            try {
                String key = device.getAddress() + "|" + d.getCharacteristic().getUuid();
                byte[] v = subs.contains(key) ? new byte[]{1, 0} : new byte[]{0, 0};
                server.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, v);
            } catch (Exception ignored) { }
        }
        @Override public void onDescriptorWriteRequest(BluetoothDevice device, int requestId, BluetoothGattDescriptor d, boolean prepared, boolean responseNeeded, int offset, byte[] value) {
            try {
                if (CCCD.equals(d.getUuid())) {
                    String key = device.getAddress() + "|" + d.getCharacteristic().getUuid();
                    if (value != null && value.length > 0 && (value[0] & 0x01) != 0) subs.add(key); else subs.remove(key);
                    emitState();
                }
                if (responseNeeded) server.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value);
            } catch (Exception ignored) { }
        }
    };

    private void stopBridgeInternal() {
        bridgeOn = false; advertising = false;
        main.removeCallbacks(ticker);
        try { if (advertiser != null) advertiser.stopAdvertising(advCallback); } catch (Exception ignored) { }
        try { if (server != null) { server.clearServices(); server.close(); } } catch (Exception ignored) { }
        server = null; clients.clear(); subs.clear(); toAdd.clear();
        restoreName();
    }

    @PluginMethod
    public void bridgeStop(PluginCall call) { stopBridgeInternal(); emitState(); call.resolve(bridgeState()); }

    @PluginMethod
    public void bridgeStatus(PluginCall call) { call.resolve(bridgeState()); }

    /** L'app web manda i valori correnti circa una volta al secondo. */
    @PluginMethod
    public void bridgeUpdate(PluginCall call) {
        Double p = call.getDouble("power", 0.0), c = call.getDouble("cadence", 0.0), s = call.getDouble("speed", 0.0);
        livePower = (int) Math.round(p == null ? 0 : p); liveCad = c == null ? 0 : c; liveSpeed = s == null ? 0 : s; liveAt = SystemClock.elapsedRealtime();
        call.resolve();
    }

    @Override protected void handleOnDestroy() { stopBridgeInternal(); shutdownTts(); }

    /* ------------------------------------------------------------------ schermo, file, stampa */
    @PluginMethod
    public void keepAwake(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    private static String safeName(String n) {
        String s = n == null ? "rullo" : n.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        return s.isEmpty() ? "rullo" : s;
    }

    /** Salva nella cartella Download del telefono. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        try {
            String name = safeName(call.getString("name")), mime = call.getString("mime", "application/octet-stream");
            byte[] bytes = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
            JSObject r = new JSObject();
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, name); v.put(MediaStore.Downloads.MIME_TYPE, mime);
                v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) { call.reject("Il telefono non ha creato il file"); return; }
                try (OutputStream o = getContext().getContentResolver().openOutputStream(uri)) { o.write(bytes); }
                r.put("where", "Download/" + name);
            } else {
                File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) { call.reject("Nessuna cartella disponibile"); return; }
                dir.mkdirs();
                File f = new File(dir, name);
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(bytes); }
                r.put("where", f.getAbsolutePath());
            }
            call.resolve(r);
        } catch (Exception e) { call.reject("File non salvato: " + e.getMessage()); }
    }

    /** Apre il menu «Condividi» di Android con il file (e un testo). */
    @PluginMethod
    public void shareFile(PluginCall call) {
        try {
            String name = safeName(call.getString("name")), mime = call.getString("mime", "application/octet-stream");
            byte[] bytes = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
            File dir = new File(getContext().getCacheDir(), "shared"); dir.mkdirs();
            File f = new File(dir, name);
            try (FileOutputStream o = new FileOutputStream(f)) { o.write(bytes); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri);
            String text = call.getString("text"), title = call.getString("title");
            if (text != null) i.putExtra(Intent.EXTRA_TEXT, text);
            if (title != null) i.putExtra(Intent.EXTRA_SUBJECT, title);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(i, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) { call.reject("Condivisione non riuscita: " + e.getMessage()); }
    }

    @PluginMethod
    public void shareText(PluginCall call) {
        try {
            Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, call.getString("text", ""));
            Intent chooser = Intent.createChooser(i, call.getString("title"));
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) { call.reject("Condivisione non riuscita: " + e.getMessage()); }
    }

    /** Stampa (o salva in PDF) la pagina così com'è: serve al «Report per il coach». */
    @PluginMethod
    public void printPage(PluginCall call) {
        final String job = safeName(call.getString("name", "Report"));
        getActivity().runOnUiThread(() -> {
            try {
                WebView wv = getBridge().getWebView();
                PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                pm.print(job, wv.createPrintDocumentAdapter(job), new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
                call.resolve();
            } catch (Exception e) { call.reject("Stampa non riuscita: " + e.getMessage()); }
        });
    }

    /* ------------------------------------------------------------------ voce di sistema */
    private TextToSpeech tts; private boolean ttsReady;
    private final ArrayList<Runnable> ttsWaiting = new ArrayList<>();

    private void withTts(Runnable r) {
        if (ttsReady) { r.run(); return; }
        ttsWaiting.add(r);
        if (tts != null) return;
        tts = new TextToSpeech(getContext(), status -> main.post(() -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { ttsState(true); }
                @Override public void onDone(String id) { ttsState(false); }
                @Override public void onError(String id) { ttsState(false); }
            });
            ArrayList<Runnable> w = new ArrayList<>(ttsWaiting); ttsWaiting.clear();
            if (ttsReady) for (Runnable x : w) x.run();
        }));
    }
    private void ttsState(boolean speaking) {
        try { JSObject o = new JSObject(); o.put("speaking", speaking); notifyListeners("ttsState", o); } catch (Exception ignored) { }
    }
    private void shutdownTts() { try { if (tts != null) { tts.stop(); tts.shutdown(); } } catch (Exception ignored) { } tts = null; ttsReady = false; }

    @PluginMethod
    public void ttsVoices(PluginCall call) {
        withTts(() -> {
            JSArray a = new JSArray();
            try {
                java.util.Set<Voice> vs = tts.getVoices();
                if (vs != null) for (Voice v : vs) {
                    JSObject o = new JSObject();
                    o.put("name", v.getName()); o.put("lang", v.getLocale().toLanguageTag());
                    o.put("local", !v.isNetworkConnectionRequired());
                    a.put(o);
                }
            } catch (Exception ignored) { }
            JSObject r = new JSObject(); r.put("voices", a); call.resolve(r);
        });
    }

    @PluginMethod
    public void ttsSpeak(PluginCall call) {
        final String text = call.getString("text", ""), lang = call.getString("lang", "it-IT"), voice = call.getString("voice");
        final Double rate = call.getDouble("rate", 1.0), pitch = call.getDouble("pitch", 1.0);
        withTts(() -> {
            try {
                if (voice != null && !voice.isEmpty() && tts.getVoices() != null) {
                    for (Voice v : tts.getVoices()) if (v.getName().equals(voice)) { tts.setVoice(v); break; }
                } else tts.setLanguage(Locale.forLanguageTag(lang));
                tts.setSpeechRate((float) (rate == null ? 1.0 : rate)); tts.setPitch((float) (pitch == null ? 1.0 : pitch));
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "rullo");
            } catch (Exception ignored) { }
            call.resolve();
        });
    }

    @PluginMethod
    public void ttsStop(PluginCall call) { try { if (tts != null) tts.stop(); } catch (Exception ignored) { } call.resolve(); }
}
