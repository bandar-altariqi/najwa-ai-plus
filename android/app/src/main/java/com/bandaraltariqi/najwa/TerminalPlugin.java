// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

package com.bandaraltariqi.najwa;

import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import dadb.AdbKeyPair;
import dadb.AdbShellResponse;
import dadb.Dadb;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.Reader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The terminal a model can use on this phone (src/phone-terminal.js), each
 * command only after the user allowed it in the chat:
 *
 * run({command, timeoutMs}): a shell command on the phone (sh, as this app, in
 * its own "terminal" folder).
 *
 * adb({host, port, op, args, timeoutMs}): ADB to a device on the network (a TV
 * or another phone with network debugging on), spoken by the app itself
 * (dadb), since a phone has no adb program. op: connect, shell, install,
 * uninstall, push, pull, reboot, root, unroot. The first time, the device
 * asks whether to allow this phone's key.
 *
 * Both resolve with {code, output, timedOut, cut}.
 */
@CapacitorPlugin(name = "Terminal")
public class TerminalPlugin extends Plugin {

    private static final int MAX_OUTPUT = 20000;
    private static final long MAX_DOWNLOAD = 500L * 1024 * 1024;
    private final ExecutorService pool = Executors.newCachedThreadPool();

    private File home() {
        File dir = new File(getContext().getFilesDir(), "terminal");
        dir.mkdirs();
        return dir;
    }

    private File local(String path) {
        File f = new File(path);
        return f.isAbsolute() ? f : new File(home(), path);
    }

    private static JSObject result(int code, String output, boolean timedOut) {
        JSObject out = new JSObject();
        boolean cut = output.length() > MAX_OUTPUT;
        out.put("code", code);
        out.put("output", cut ? output.substring(0, MAX_OUTPUT) : output);
        out.put("cut", cut);
        out.put("timedOut", timedOut);
        return out;
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject out = new JSObject();
        out.put("home", home().getAbsolutePath());
        call.resolve(out);
    }

    @PluginMethod
    public void run(PluginCall call) {
        String command = call.getString("command");
        if (command == null || command.trim().isEmpty()) {
            call.reject("command is needed");
            return;
        }
        long timeout = call.getInt("timeoutMs", 30000);  // (getLong ignores a JS number: it arrives as an Integer)
        pool.execute(() -> {
            Process p = null;
            try {
                p = new ProcessBuilder("/system/bin/sh", "-c", command).directory(home()).redirectErrorStream(true).start();
                p.getOutputStream().close();
                StringBuilder text = new StringBuilder();
                Process proc = p;
                Future<?> reading = pool.submit(() -> {
                    try (Reader r = new InputStreamReader(proc.getInputStream(), "UTF-8")) {
                        char[] buf = new char[4096];
                        int n;
                        while ((n = r.read(buf)) > 0) {
                            // Keep draining past the limit so the program isn't blocked.
                            synchronized (text) {
                                if (text.length() <= MAX_OUTPUT) text.append(buf, 0, n);
                            }
                        }
                    } catch (Exception ignored) {
                        // The program was stopped.
                    }
                });
                boolean done = p.waitFor(timeout, TimeUnit.MILLISECONDS);
                if (!done) p.destroyForcibly();
                try {
                    reading.get(2, TimeUnit.SECONDS);
                } catch (Exception ignored) {
                    // Output still open (a child kept it): use what came.
                }
                synchronized (text) {
                    call.resolve(result(done ? p.exitValue() : -1, text.toString(), !done));
                }
            } catch (Exception e) {
                if (p != null) p.destroyForcibly();
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
            }
        });
    }

    private AdbKeyPair key() throws Exception {
        File priv = new File(getContext().getFilesDir(), "adbkey");
        File pub = new File(getContext().getFilesDir(), "adbkey.pub");
        if (!priv.exists() || !pub.exists()) AdbKeyPair.generate(priv, pub);
        return AdbKeyPair.read(priv, pub);
    }

    // An APK (or any file) to send: a path on the phone, or downloaded from a link first.
    private File source(String where) throws Exception {
        if (!where.startsWith("http://") && !where.startsWith("https://")) {
            File f = local(where);
            if (!f.isFile()) throw new Exception("There's no file " + f.getAbsolutePath() + " on this phone.");
            return f;
        }
        HttpURLConnection c = (HttpURLConnection) new URL(where).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        c.setInstanceFollowRedirects(true);
        if (c.getResponseCode() / 100 != 2) throw new Exception("The download failed: HTTP " + c.getResponseCode());
        String name = new File(new URL(where).getPath()).getName();
        File f = new File(getContext().getCacheDir(), "adb-" + (name.isEmpty() ? "download" : name));
        long total = 0;
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > MAX_DOWNLOAD) throw new Exception("The download is bigger than 500 MB.");
                out.write(buf, 0, n);
            }
        }
        return f;
    }

    private static String arg(List<String> args, int i, String what) throws Exception {
        if (args.size() <= i || args.get(i).isEmpty()) throw new Exception(what + " is needed");
        return args.get(i);
    }

    private JSObject adbOp(Dadb dadb, String op, List<String> args) throws Exception {
        switch (op) {
            case "connect": {
                AdbShellResponse r = dadb.shell("getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release");
                return result(r.getExitCode(), "Connected.\n" + r.getAllOutput(), false);
            }
            case "shell": {
                AdbShellResponse r = dadb.shell(arg(args, 0, "A command"));
                return result(r.getExitCode(), r.getAllOutput(), false);
            }
            case "install": {
                File f = source(arg(args, 0, "The APK"));
                dadb.install(f, args.subList(1, args.size()).toArray(new String[0]));
                return result(0, "Installed " + f.getName() + ".", false);
            }
            case "uninstall":
                dadb.uninstall(arg(args, 0, "The package name"));
                return result(0, "Uninstalled " + args.get(0) + ".", false);
            case "push": {
                File f = source(arg(args, 0, "The file"));
                dadb.push(f, arg(args, 1, "Where to put it on the device"), 0644, f.lastModified());
                return result(0, "Sent " + f.getName() + " to " + args.get(1) + ".", false);
            }
            case "pull": {
                File f = local(args.size() > 1 ? args.get(1) : new File(arg(args, 0, "The file on the device")).getName());
                dadb.pull(f, args.get(0));
                return result(0, "Saved to " + f.getAbsolutePath() + " (" + f.length() + " bytes).", false);
            }
            case "reboot":
                dadb.open("reboot:" + (args.isEmpty() ? "" : args.get(0))).close();
                return result(0, "Restarting the device.", false);
            case "root":
                dadb.root();
                return result(0, "adbd is running as root.", false);
            case "unroot":
                dadb.unroot();
                return result(0, "adbd is running as a normal user.", false);
            default:
                throw new Exception("Unknown adb command: " + op);
        }
    }

    @PluginMethod
    public void adb(PluginCall call) {
        String host = call.getString("host");
        String op = call.getString("op", "shell");
        if (host == null || host.isEmpty()) {
            call.reject("host is needed");
            return;
        }
        if (Build.VERSION.SDK_INT < 26) {
            call.reject("ADB needs Android 8 or newer on this phone.");
            return;
        }
        int port = call.getInt("port", 5555);
        long timeout = call.getInt("timeoutMs", 120000);
        List<String> args = new ArrayList<>();
        JSArray list = call.getArray("args", new JSArray());
        for (int i = 0; i < list.length(); i++) args.add(list.optString(i, ""));
        AtomicReference<Dadb> open = new AtomicReference<>();
        Future<JSObject> job = pool.submit(() -> {
            // Up to a minute to answer: the first time, someone taps Allow on the device.
            try (Dadb dadb = Dadb.create(host, port, key(), 10000, 60000, false)) {
                open.set(dadb);
                return adbOp(dadb, op, args);
            }
        });
        pool.execute(() -> {
            try {
                call.resolve(job.get(timeout, TimeUnit.MILLISECONDS));
            } catch (TimeoutException e) {
                job.cancel(true);
                Dadb dadb = open.get();
                if (dadb != null) {
                    try {
                        dadb.close();
                    } catch (Exception ignored) {
                        // Already closed.
                    }
                }
                call.resolve(result(-1, "", true));
            } catch (Exception e) {
                Throwable cause = e.getCause() != null ? e.getCause() : e;
                String why = cause.getMessage() == null ? cause.toString() : cause.getMessage();
                call.reject("ADB to " + host + ":" + port + " failed: " + why);
            }
        });
    }
}
