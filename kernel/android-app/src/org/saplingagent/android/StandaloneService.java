package org.saplingagent.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class StandaloneService extends Service {
    enum Phase { STOPPED, PREPARING, RUNNING, FAILED }

    private static final String STOP = "org.saplingagent.android.STOP_LOCAL_PROJECT";
    private static final String CHANNEL = "local-project";
    private static final String TAG = "SaplingagentLocal";
    private static final int NOTIFICATION = 1;
    private static final long CHECK_INTERVAL_MS = 5_000;
    // Renewed on every confirmed active report; bounds the hold if the runtime stops answering.
    private static final long AI_HOLD_MS = 10 * 60_000L;
    private static final long BRIEF_HOLD_MS = 15_000;
    private static final Object PREPARATION = new Object();
    private static final Object SIGNAL = new Object();
    static volatile Phase phase = Phase.STOPPED;
    private static volatile StandaloneService current;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService monitor = Executors.newSingleThreadExecutor();
    private final Object lifecycle = new Object();
    private volatile boolean stopping;
    private boolean scheduled;
    private Process process;
    private PowerManager.WakeLock aiWake;
    private PowerManager.WakeLock briefWake;
    private PhoneBridge phoneBridge;

    @Override public void onCreate() {
        super.onCreate();
        PowerManager power = getSystemService(PowerManager.class);
        aiWake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Saplingagent:AiRunning");
        aiWake.setReferenceCounted(false);
        briefWake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Saplingagent:AiCheck");
        briefWake.setReferenceCounted(false);
        current = this;
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        startForeground(NOTIFICATION, notification());
        if (!scheduled) {
            scheduled = true;
            phase = Phase.PREPARING;
            worker.execute(() -> runProject());
        }
        return START_NOT_STICKY;
    }

    /**
     * Called when the app leaves the screen (for example when the display turns off).
     * Keeps the CPU awake briefly so the monitor can confirm whether AI is still running
     * before the device suspends, then takes the AI lock if needed.
     */
    static void checkBeforeSuspend() {
        StandaloneService service = current;
        if (service == null || service.stopping) return;
        service.briefWake.acquire(BRIEF_HOLD_MS);
        synchronized (SIGNAL) { SIGNAL.notifyAll(); }
    }

    private Notification notification() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,
            getString(R.string.local_running), NotificationManager.IMPORTANCE_LOW));
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), flags);
        PendingIntent stop = PendingIntent.getService(this, 1,
            new Intent(this, StandaloneService.class).setAction(STOP), flags);
        return new Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_sapling)
            .setContentTitle(getString(R.string.standalone_name)).setContentText(getString(R.string.local_running))
            .setContentIntent(open).setOnlyAlertOnce(true).setOngoing(true)
            .addAction(new Notification.Action.Builder(null, getString(R.string.local_stop), stop).build()).build();
    }

    private void runProject() {
        PowerManager power = getSystemService(PowerManager.class);
        PowerManager.WakeLock wake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Saplingagent:LocalStart");
        try {
            wake.acquire(5 * 60_000L);
            synchronized (PREPARATION) {
                if (stopping) return;
                startPhoneBridge();
                ProcessBuilder command = new StandaloneRuntime(this).prepare();
                synchronized (lifecycle) {
                    if (stopping) return;
                    process = command.start();
                    phase = Phase.RUNNING;
                }
            }
            monitor.execute(this::watchAi);
            int code = process.waitFor();
            if (code != 0 && !stopping) throw new IOException("Linux runtime exited with code " + code);
        } catch (IOException | InterruptedException | RuntimeException failure) {
            if (!stopping) {
                phase = Phase.FAILED;
                Log.w(TAG, "Local runtime: " + failure.getMessage());
            }
        } finally {
            if (wake.isHeld()) wake.release();
            stopSelf();
        }
    }

    /** Lets the project's MCP tools reach phone control; the project still runs if this fails. */
    private void startPhoneBridge() {
        StandaloneRuntime.clearPhoneBridgePort(this);
        PhoneBridge bridge = null;
        try {
            bridge = new PhoneBridge(this, StandaloneRuntime.clientSecret(this));
            int port = bridge.start();
            synchronized (lifecycle) {
                if (stopping) throw new IOException("service is stopping");
                StandaloneRuntime.writePhoneBridgePort(this, port);
                phoneBridge = bridge;
            }
        } catch (IOException | RuntimeException failure) {
            if (bridge != null) bridge.stop();
            StandaloneRuntime.clearPhoneBridgePort(this);
            Log.w(TAG, "Phone control bridge: " + failure.getMessage());
        }
    }

    /** Keeps the CPU awake from the first active AI run until the project reports that all runs finished. */
    private void watchAi() {
        String folder = getString(R.string.project_folder);
        File project = new File(getFilesDir(), folder);
        boolean held = false;
        try {
            while (!stopping && process != null && process.isAlive()) {
                AiWakePolicy.Decision decision = AiWakePolicy.decide(activeRuns(project));
                if (decision == AiWakePolicy.Decision.HOLD) {
                    aiWake.acquire(AI_HOLD_MS);
                    if (!held) Log.i(TAG, "AI running: keeping the CPU awake");
                    held = true;
                } else if (decision == AiWakePolicy.Decision.RELEASE && held) {
                    if (aiWake.isHeld()) aiWake.release();
                    Log.i(TAG, "AI finished: wake lock released");
                    held = false;
                }
                if (briefWake.isHeld()) briefWake.release();
                synchronized (SIGNAL) { SIGNAL.wait(CHECK_INTERVAL_MS); }
            }
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        } finally {
            if (aiWake.isHeld()) aiWake.release();
            if (briefWake.isHeld()) briefWake.release();
        }
    }

    /** Active AI runs reported by the project's agent, or null when the status is unavailable. */
    private static Integer activeRuns(File project) {
        HttpURLConnection connection = null;
        try {
            JSONObject address = new JSONObject(read(new File(project, ".runtime/runtime-address.json"), 16_384));
            int port = address.getJSONObject("ports").getInt("frontPort");
            if (port < 1024 || port > 65535) return null;
            String token = read(new File(project, "local-secrets/runtime/service-token"), 1_024).trim();
            if (token.isEmpty()) return null;
            connection = (HttpURLConnection) new URL("http://127.0.0.1:" + port + "/api/status")
                .openConnection(java.net.Proxy.NO_PROXY);
            connection.setConnectTimeout(1_000);
            connection.setReadTimeout(3_000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            if (connection.getResponseCode() != 200) return null;
            try (InputStream stream = connection.getInputStream()) {
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                int size;
                while ((size = stream.read(buffer)) != -1) {
                    if (body.size() + size > 262_144) return null;
                    body.write(buffer, 0, size);
                }
                JSONObject status = new JSONObject(new String(body.toByteArray(), StandardCharsets.UTF_8));
                return status.has("activeRuns") ? status.optInt("activeRuns", 0) : null;
            }
        } catch (IOException | JSONException | RuntimeException failure) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String read(File file, int limit) throws IOException {
        if (!file.isFile() || file.length() > limit) throw new IOException("Unavailable " + file.getName());
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    @Override public void onDestroy() {
        synchronized (lifecycle) {
            stopping = true;
            if (process != null && process.isAlive()) process.destroy();
            if (phase != Phase.FAILED) phase = Phase.STOPPED;
        }
        if (current == this) current = null;
        synchronized (SIGNAL) { SIGNAL.notifyAll(); }
        worker.shutdownNow();
        monitor.shutdownNow();
        PhoneBridge bridge;
        synchronized (lifecycle) {
            bridge = phoneBridge;
            phoneBridge = null;
            StandaloneRuntime.clearPhoneBridgePort(this);
        }
        if (bridge != null) bridge.stop();
        if (aiWake.isHeld()) aiWake.release();
        if (briefWake.isHeld()) briefWake.release();
        super.onDestroy();
    }
}
