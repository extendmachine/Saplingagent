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

import java.io.File;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class StandaloneService extends Service {
    enum Phase { STOPPED, PREPARING, RUNNING, FAILED }

    private static final String STOP = "org.saplingagent.android.STOP_LOCAL_PROJECT";
    private static final String CHANNEL = "local-project";
    private static final int NOTIFICATION = 1;
    private static final Object PREPARATION = new Object();
    static volatile Phase phase = Phase.STOPPED;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Object lifecycle = new Object();
    private volatile boolean stopping;
    private boolean scheduled;
    private Process process;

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
                ProcessBuilder command = new StandaloneRuntime(this).prepare();
                synchronized (lifecycle) {
                    if (stopping) return;
                    process = command.start();
                    phase = Phase.RUNNING;
                }
            }
            int code = process.waitFor();
            if (code != 0 && !stopping) throw new IOException("Linux runtime exited with code " + code);
        } catch (IOException | InterruptedException | RuntimeException failure) {
            if (!stopping) {
                phase = Phase.FAILED;
                Log.w("SaplingagentLocal", "Local runtime: " + failure.getMessage());
            }
        } finally {
            if (wake.isHeld()) wake.release();
            stopSelf();
        }
    }

    @Override public void onDestroy() {
        synchronized (lifecycle) {
            stopping = true;
            if (process != null && process.isAlive()) process.destroy();
            if (phase != Phase.FAILED) phase = Phase.STOPPED;
        }
        worker.shutdownNow();
        super.onDestroy();
    }
}
