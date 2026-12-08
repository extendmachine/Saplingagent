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
import java.nio.file.attribute.BasicFileAttributes;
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
        updateResolver(rootfs);
        String inside = "/opt/saplingagent/" + folder;
        directory(new File(rootfs, inside.substring(1)));
        for (String mount : Arrays.asList("proc", "dev", "run", "tmp")) directory(new File(rootfs, mount));
        ProcessBuilder command = new ProcessBuilder(new File(libraries, "libproot.so").getPath(),
            "--kill-on-exit", "--link2symlink", "-0", "-r", rootfs.getPath(),
            "-b", "/proc", "-b", "/dev", "-b", project.getPath() + ":" + inside,
            "-b", startup.getPath() + ":/run/saplingagent-start.sh", "-w", inside,
            "/usr/bin/env", "-i", "HOME=/root", "LANG=C.UTF-8", "PATH=/usr/local/bin:/usr/bin:/bin",
            "/bin/bash", "/run/saplingagent-start.sh", inside);
        Map<String, String> env = command.environment();
        env.put("PROOT_TMP_DIR", work.getPath());
        env.put("PROOT_LOADER", new File(libraries, "libproot_loader.so").getPath());
        env.put("LD_LIBRARY_PATH", libraries.getPath());
        command.directory(files).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.appendTo(log));
        return command;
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
