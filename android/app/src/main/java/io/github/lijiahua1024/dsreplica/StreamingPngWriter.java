package io.github.lijiahua1024.dsreplica;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.zip.CRC32;
import java.util.zip.Deflater;

/** Streams an opaque RGB PNG row-by-row to disk using O(width) memory. */
final class StreamingPngWriter {
    private static final byte[] SIGNATURE = {
        (byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A
    };
    private static final int IDAT_CHUNK_BYTES = 32 * 1024;

    private final OutputStream out;
    private final Deflater deflater;
    private final CRC32 crc = new CRC32();
    private final byte[] rowBuffer;
    private final byte[] deflateBuffer = new byte[16 * 1024];
    private final ByteArrayOutputStream idatBuffer = new ByteArrayOutputStream(IDAT_CHUNK_BYTES);
    private boolean finished;

    StreamingPngWriter(File target, int width, int height) throws IOException {
        if (width <= 0 || height <= 0) {
            throw new IllegalArgumentException("Invalid PNG dimensions");
        }
        this.rowBuffer = new byte[1 + width * 3];
        this.deflater = new Deflater(3);
        this.out = new BufferedOutputStream(new FileOutputStream(target), 64 * 1024);
        try {
            out.write(SIGNATURE);
            byte[] ihdr = new byte[13];
            putInt(ihdr, 0, width);
            putInt(ihdr, 4, height);
            ihdr[8] = 8; // bit depth
            ihdr[9] = 2; // RGB color type
            ihdr[10] = 0;
            ihdr[11] = 0;
            ihdr[12] = 0;
            writeChunk(new byte[]{'I', 'H', 'D', 'R'}, ihdr, ihdr.length);
        } catch (IOException error) {
            abort();
            throw error;
        }
    }

    void writeRows(int[] argbPixels, int width, int rowCount) throws IOException {
        if (finished) throw new IllegalStateException("PNG writer already finished");
        for (int row = 0; row < rowCount; row++) {
            int offset = row * width;
            // PNG Sub filter (type 1): each RGB channel encodes delta from previous pixel.
            rowBuffer[0] = 1;
            int prevR = 0;
            int prevG = 0;
            int prevB = 0;
            int dst = 1;
            for (int col = 0; col < width; col++) {
                int argb = argbPixels[offset + col];
                int r = (argb >> 16) & 0xFF;
                int g = (argb >> 8) & 0xFF;
                int b = argb & 0xFF;
                rowBuffer[dst++] = (byte) (r - prevR);
                rowBuffer[dst++] = (byte) (g - prevG);
                rowBuffer[dst++] = (byte) (b - prevB);
                prevR = r;
                prevG = g;
                prevB = b;
            }
            deflater.setInput(rowBuffer, 0, dst);
            drainDeflater(false);
        }
    }

    void finish() throws IOException {
        if (finished) return;
        finished = true;
        try {
            deflater.finish();
            drainDeflater(true);
            flushIdat();
            writeChunk(new byte[]{'I', 'E', 'N', 'D'}, new byte[0], 0);
            out.flush();
        } finally {
            deflater.end();
            out.close();
        }
    }

    void abort() {
        if (finished) return;
        finished = true;
        deflater.end();
        try {
            out.close();
        } catch (IOException ignored) {
            // Best-effort cleanup on aborted capture.
        }
    }

    private void drainDeflater(boolean finishing) throws IOException {
        while (true) {
            int written = deflater.deflate(deflateBuffer, 0, deflateBuffer.length);
            if (written > 0) {
                idatBuffer.write(deflateBuffer, 0, written);
                if (idatBuffer.size() >= IDAT_CHUNK_BYTES) {
                    flushIdat();
                }
            } else if (finishing ? deflater.finished() : deflater.needsInput()) {
                break;
            }
        }
    }

    private void flushIdat() throws IOException {
        if (idatBuffer.size() == 0) return;
        byte[] data = idatBuffer.toByteArray();
        idatBuffer.reset();
        writeChunk(new byte[]{'I', 'D', 'A', 'T'}, data, data.length);
    }

    private void writeChunk(byte[] type, byte[] data, int length) throws IOException {
        byte[] header = new byte[4];
        putInt(header, 0, length);
        out.write(header);
        out.write(type);
        if (length > 0) {
            out.write(data, 0, length);
        }
        crc.reset();
        crc.update(type, 0, 4);
        if (length > 0) {
            crc.update(data, 0, length);
        }
        putInt(header, 0, (int) crc.getValue());
        out.write(header);
    }

    private static void putInt(byte[] buffer, int offset, int value) {
        buffer[offset] = (byte) (value >>> 24);
        buffer[offset + 1] = (byte) (value >>> 16);
        buffer[offset + 2] = (byte) (value >>> 8);
        buffer[offset + 3] = (byte) value;
    }
}
