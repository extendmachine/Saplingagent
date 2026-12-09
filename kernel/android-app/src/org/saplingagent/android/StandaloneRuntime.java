package org.saplingagent.android;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;
import java.util.Map;

final class StandaloneRuntime {
    private final Context context;
    private final File files;
    private final File libraries;
    private final String folder;

    StandaloneRuntime(Context context) {
        this.context = context;
        files = context.getFilesDir();
        libraries = new File(context.getApplicationInfo().nativeLibraryDir);
        folder = context.getString(R.string.project_folder);
    }

    ProcessBuilder prepare() throws IOException, InterruptedException {
        File logDirectory = new File(files, "logs/android-runtime");
        directory(logDirectory);
        File log = new File(logDirectory, new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date()) + ".log");
        File rootfs = install("debian.tar.gz", "debian-v1", log);
        File project = install("project.tar.gz", folder, log);
        File work = new File(files, ".android-runtime");
        directory(work);
        File startup = new File(work, "start.sh");
        try (InputStream source = context.getAssets().open("start.sh"); OutputStream target = new FileOutputStream(startup)) {
            copy(source, target);
        }
        File secret = clientSecretFile(context);
        clientSecret(context);
        File bridge = phoneBridgeFile(context);
        if (!bridge.exists()) Files.write(bridge.toPath(), new byte[0]);
        updateResolver(rootfs);
        String inside = "/opt/saplingagent/" + folder;
        directory(new File(rootfs, inside.substring(1)));
        for (String mount : Arrays.asList("proc", "dev", "run", "tmp")) directory(new File(rootfs, mount));
        ProcessBuilder command = new ProcessBuilder(new File(libraries, "libproot.so").getPath(),
            "--kill-on-exit", "--link2symlink", "-0", "-r", rootfs.getPath(),
            "-b", "/proc", "-b", "/dev", "-b", project.getPath() + ":" + inside,
            "-b", startup.getPath() + ":/run/saplingagent-start.sh",
            "-b", secret.getPath() + ":/run/saplingagent-client-secret",
            "-b", bridge.getPath() + ":/run/saplingagent-phone-bridge", "-w", inside,
            "/usr/bin/env", "-i", "HOME=/root", "LANG=C.UTF-8", "PATH=/usr/local/bin:/usr/bin:/bin",
            "/bin/bash", "/run/saplingagent-start.sh", inside);
        Map<String, String> env = command.environment();
        env.put("PROOT_TMP_DIR", work.getPath());
        env.put("PROOT_LOADER", new File(libraries, "libproot_loader.so").getPath());
        env.put("LD_LIBRARY_PATH", libraries.getPath());
        command.directory(files).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.appendTo(log));
        return command;
    }

    /** App-private secret the WebView presents as a cookie; other apps cannot read it. */
    static synchronized String clientSecret(Context context) throws IOException {
        File file = clientSecretFile(context);
        if (file.isFile()) {
            String existing = new String(Files.readAllBytes(file.toPath()), StandardCharsets.US_ASCII).trim();
            if (existing.matches("[0-9a-f]{64}")) return existing;
        }
        directory(file.getParentFile());
        byte[] random = new byte[32];
        new SecureRandom().nextBytes(random);
        StringBuilder hex = new StringBuilder(64);
        for (byte value : random) hex.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        File staged = new File(file.getParentFile(), ".client-secret.tmp");
        Files.write(staged.toPath(), hex.toString().getBytes(StandardCharsets.US_ASCII));
        staged.setReadable(false, false);
        staged.setReadable(true, true);
        staged.setWritable(false, false);
        staged.setWritable(true, true);
        Files.move(staged.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        return hex.toString();
    }

    /** The phone-control bridge port, read by the project's MCP tools inside PRoot. */
    static void writePhoneBridgePort(Context context, int port) throws IOException {
        recordPhoneBridge(context, Integer.toString(port));
    }

    /**
     * Empties the port file so the MCP tools never send the client secret to a port this app
     * no longer owns. Called before the bridge starts, when it fails and when the service stops.
     */
    static void clearPhoneBridgePort(Context context) {
        try {
            recordPhoneBridge(context, "");
        } catch (IOException failure) {
            if (!phoneBridgeFile(context).delete() && phoneBridgeFile(context).exists()) {
                android.util.Log.w("SaplingagentLocal", "Could not clear the phone bridge port: " + failure.getMessage());
            }
        }
    }

    private static void recordPhoneBridge(Context context, String value) throws IOException {
        File file = phoneBridgeFile(context);
        directory(file.getParentFile());
        File staged = new File(file.getParentFile(), ".phone-bridge.tmp");
        Files.write(staged.toPath(), value.getBytes(StandardCharsets.UTF_8));
        if (!staged.renameTo(file)) throw new IOException("Could not record the phone bridge port.");
    }

    private static File phoneBridgeFile(Context context) {
        return new File(context.getFilesDir(), ".android-runtime/phone-bridge");
    }

    private static File clientSecretFile(Context context) {
        return new File(context.getFilesDir(), ".android-runtime/client-secret");
    }

    private void updateResolver(File rootfs) throws IOException {
        ConnectivityManager manager = context.getSystemService(ConnectivityManager.class);
        Network active = manager.getActiveNetwork();
        LinkProperties link = active == null ? null : manager.getLinkProperties(active);
        if (link == null || link.getDnsServers().isEmpty()) return;
        StringBuilder contents = new StringBuilder();
        for (InetAddress address : link.getDnsServers()) {
            contents.append("nameserver ").append(address.getHostAddress()).append('\n');
        }
        Files.write(new File(rootfs, "etc/resolv.conf").toPath(), contents.toString().getBytes(StandardCharsets.US_ASCII));
    }

    private File install(String asset, String name, File log) throws IOException, InterruptedException {
        File destination = new File(files, name);
        if (Files.isDirectory(destination.toPath(), LinkOption.NOFOLLOW_LINKS)) return destination;
        File stage = new File(files, ".extract-" + name);
        erase(stage.toPath());
        directory(stage);
        Process extractor = new ProcessBuilder("/system/bin/toybox", "tar", "-xozf", "-", "-C", stage.getPath())
            .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.appendTo(log)).start();
        try {
            try (InputStream source = context.getAssets().open(asset); OutputStream target = extractor.getOutputStream()) {
                copy(source, target);
            }
            if (extractor.waitFor() != 0 || !stage.renameTo(destination)) throw new IOException("Could not install " + asset);
        } finally {
            if (extractor.isAlive()) extractor.destroy();
        }
        return destination;
    }

    private static void copy(InputStream source, OutputStream target) throws IOException {
        byte[] buffer = new byte[128 * 1024];
        int size;
        while ((size = source.read(buffer)) != -1) target.write(buffer, 0, size);
    }

    private static void directory(File path) throws IOException {
        if (!path.isDirectory() && !path.mkdirs()) throw new IOException("Could not create " + path.getName());
    }

    private static void erase(Path path) throws IOException {
        if (!Files.exists(path, LinkOption.NOFOLLOW_LINKS)) return;
        Files.walkFileTree(path, new SimpleFileVisitor<Path>() {
            @Override public FileVisitResult visitFile(Path file, BasicFileAttributes ignored) throws IOException {
                Files.delete(file);
                return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult postVisitDirectory(Path directory, IOException failure) throws IOException {
                if (failure != null) throw failure;
                Files.delete(directory);
                return FileVisitResult.CONTINUE;
            }
        });
    }
}
