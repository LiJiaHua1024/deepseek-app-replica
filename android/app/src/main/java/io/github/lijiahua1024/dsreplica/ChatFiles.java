package io.github.lijiahua1024.dsreplica;

import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.util.Base64;
import android.util.Log;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/** Immutable attachment and externalized session bytes, referenced by SQLite only after a durable write. */
final class ChatFiles {
    private static final Pattern TOKEN = Pattern.compile("[0-9a-f-]{36}");
    private record Upload(Object owner, FileOutputStream stream) {}

    private final File directory;
    private final Map<String, Upload> uploads = new HashMap<>();
    private final Map<String, Integer> pinned = new HashMap<>();
    private boolean directorySynced;

    ChatFiles(File filesDir) {
        directory = new File(filesDir, "chat-attachments");
    }

    synchronized String begin(Object owner) throws IOException {
        if (!directory.isDirectory() && !directory.mkdirs()) {
            throw new IOException("Unable to create the attachment directory");
        }
        String token = UUID.randomUUID().toString();
        uploads.put(token, new Upload(owner, new FileOutputStream(file(token))));
        return token;
    }

    synchronized void append(Object owner, String token, String data) throws IOException {
        Upload upload = uploads.get(token);
        if (upload == null || upload.owner() != owner || upload.stream() == null
                || data.length() > 1_048_576) {
            throw new IOException("Invalid attachment upload");
        }
        upload.stream().write(Base64.decode(data, Base64.NO_WRAP));
    }

    synchronized void appendUtf8(Object owner, String token, String text) throws IOException {
        Upload upload = uploads.get(token);
        if (upload == null || upload.owner() != owner || upload.stream() == null
                || text.length() > 1_048_576) {
            throw new IOException("Invalid text upload");
        }
        upload.stream().write(text.getBytes(StandardCharsets.UTF_8));
    }

    synchronized void appendBytes(Object owner, String token, byte[] data) throws IOException {
        Upload upload = uploads.get(token);
        if (upload == null || upload.owner() != owner || upload.stream() == null) {
            throw new IOException("Invalid binary upload");
        }
        upload.stream().write(data);
    }

    synchronized void pin(String token) {
        if (token != null && TOKEN.matcher(token).matches()) {
            pinned.put(token, pinned.getOrDefault(token, 0) + 1);
        }
    }

    synchronized void unpin(String token) {
        if (token == null) return;
        Integer count = pinned.get(token);
        if (count == null) return;
        if (count <= 1) pinned.remove(token);
        else pinned.put(token, count - 1);
    }

    synchronized void prepare(Object owner, String token) throws IOException {
        Upload upload = uploads.get(token);
        if (upload == null || upload.owner() != owner || upload.stream() == null) {
            throw new IOException("Attachment upload is unavailable");
        }
        upload.stream().getFD().sync();
        upload.stream().close();
        uploads.put(token, new Upload(owner, null));
    }

    synchronized void syncDirectory() throws Exception {
        File[] targets = directorySynced
            ? new File[]{directory}
            : new File[]{directory, directory.getParentFile()};
        for (File path : targets) {
            if (path == null) continue;
            try {
                FileDescriptor fd = Os.open(path.getPath(), OsConstants.O_RDONLY, 0);
                try {
                    Os.fsync(fd);
                } finally {
                    Os.close(fd);
                }
            } catch (ErrnoException error) {
                int errno = error.errno;
                if (errno == OsConstants.EINVAL || errno == OsConstants.EBADF
                        || errno == OsConstants.EPERM || errno == OsConstants.EACCES
                        || errno == OsConstants.EROFS) {
                    if (!directorySynced) {
                        Log.w("ChatFiles", "Directory fsync skipped (" + errno + ")");
                    }
                } else {
                    throw error;
                }
            }
        }
        directorySynced = true;
    }

    synchronized void committed(String token) {
        uploads.remove(token);
    }

    synchronized void abandon(Object owner, String token) {
        Upload upload = uploads.get(token);
        if (upload == null || upload.owner() != owner) return;
        uploads.remove(token);
        // A prepared file may be referenced if SQLite reported an ambiguous commit failure.
        if (upload.stream() == null) return;
        try {
            upload.stream().close();
        } catch (IOException ignored) {
            // The file has no committed reference and can be reclaimed.
        }
        delete(token);
    }

    synchronized void abandonAll(Object owner) {
        for (String token : uploads.keySet().toArray(new String[0])) {
            abandon(owner, token);
        }
    }

    synchronized InputStream open(String token) throws IOException {
        if (!TOKEN.matcher(token).matches() || uploads.containsKey(token)) {
            throw new IOException("Invalid attachment path");
        }
        return new FileInputStream(file(token));
    }

    synchronized String[] candidates() {
        String[] names = directory.list((dir, name) -> TOKEN.matcher(name).matches());
        return names == null ? new String[0] : names;
    }

    synchronized boolean delete(String token) {
        if (uploads.containsKey(token) || pinned.containsKey(token)) return false;
        File file = file(token);
        return file.delete() || !file.exists();
    }

    private File file(String token) {
        return new File(directory, token);
    }
}
