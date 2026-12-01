package io.github.lijiahua1024.dsreplica;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.View;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Renders rich share HTML in an offscreen WebView strip-by-strip into a streamed PNG file. */
final class ImageShare {
    interface AssetResolver {
        WebResourceResponse resolveBundledAsset(WebResourceRequest request);
    }

    interface CaptureCallback {
        void onComplete(boolean ok, String token, int width, int height, String error);
    }

    interface ResultCallback {
        void onResult(boolean ok);
    }

    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final String SHARE_CARD_CSP =
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        + "img-src 'self' https: data: blob:; font-src 'self' data:; "
        + "frame-src 'none'; base-uri 'none'; form-action 'none';";
    private static final int MAX_HEIGHT_PX = 120_000;
    private static final int METRICS_POLL_MS = 30;
    private static final int METRICS_TIMEOUT_MS = 4500;
    private static final int STRIP_VISUAL_TIMEOUT_MS = 2000;

    private static final class CapturedImage {
        final File file;
        final Uri uri;
        volatile boolean shared;

        CapturedImage(File file, Uri uri) {
            this.file = file;
            this.uri = uri;
        }
    }

    private final Activity activity;
    private final FrameLayout hostFrame;
    private final ImageSave imageSave;
    private final AssetResolver assetResolver;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final ConcurrentHashMap<String, CapturedImage> previews = new ConcurrentHashMap<>();
    private final AtomicInteger tokenSequence = new AtomicInteger();

    private ActiveCapture active;
    private boolean destroyed;

    ImageShare(Activity activity, FrameLayout hostFrame, ImageSave imageSave, AssetResolver assetResolver) {
        this.activity = activity;
        this.hostFrame = hostFrame;
        this.imageSave = imageSave;
        this.assetResolver = assetResolver;
    }

    void capture(String requestId, String html, String bgColorHex, int widthCssPx, CaptureCallback callback) {
        mainHandler.post(() -> {
            if (destroyed || activity.isFinishing() || activity.isDestroyed()) {
                callback.onComplete(false, null, 0, 0, "destroyed");
                return;
            }
            cancelActive("cancelled");
            cleanupUnshared();
            ActiveCapture session = new ActiveCapture(requestId, html, bgColorHex, widthCssPx, callback);
            active = session;
            session.start();
        });
    }

    void cancel(String requestId) {
        mainHandler.post(() -> {
            if (active != null && (requestId == null || requestId.equals(active.requestId))) {
                cancelActive("cancelled");
            }
        });
    }

    WebResourceResponse openPreview(String token) {
        if (token == null || token.isEmpty()) return null;
        CapturedImage item = previews.get(token);
        if (item == null || !item.file.isFile()) return null;
        try {
            return new WebResourceResponse("image/png", null, 200, "OK",
                Maps.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff"),
                new FileInputStream(item.file));
        } catch (FileNotFoundException ignored) {
            return null;
        }
    }

    void saveToGallery(String token, String fileName, ResultCallback callback) {
        CapturedImage item = token == null ? null : previews.get(token);
        if (item == null || !item.file.isFile()) {
            mainHandler.post(() -> callback.onResult(false));
            return;
        }
        executor.execute(() -> {
            boolean saved = !destroyed && imageSave.saveFile(item.file, "DeepSeek", fileName, "image/png");
            mainHandler.post(() -> callback.onResult(saved));
        });
    }

    boolean openSystemShare(String token, String title) {
        CapturedImage item = token == null ? null : previews.get(token);
        if (item == null || !item.file.isFile() || activity.isFinishing() || activity.isDestroyed()) {
            return false;
        }
        try {
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType("image/png")
                .putExtra(Intent.EXTRA_STREAM, item.uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newUri(activity.getContentResolver(), "PNG", item.uri));
            activity.startActivity(Intent.createChooser(send, title));
            item.shared = true;
            return true;
        } catch (ActivityNotFoundException | SecurityException ignored) {
            return false;
        }
    }

    void discard(String token) {
        if (token == null) return;
        CapturedImage item = previews.get(token);
        if (item != null && !item.shared) {
            previews.remove(token, item);
            CaptureProvider.discard(activity, item.uri);
        }
    }

    void destroy() {
        destroyed = true;
        if (Looper.myLooper() == Looper.getMainLooper()) {
            cancelActive("destroyed");
            cleanupUnshared();
        } else {
            mainHandler.post(() -> {
                cancelActive("destroyed");
                cleanupUnshared();
            });
        }
        executor.shutdownNow();
    }

    private void cancelActive(String reason) {
        ActiveCapture current = active;
        if (current != null) {
            active = null;
            current.abort(reason);
        }
    }

    private void cleanupUnshared() {
        for (Map.Entry<String, CapturedImage> entry : previews.entrySet()) {
            CapturedImage item = entry.getValue();
            if (!item.shared && previews.remove(entry.getKey(), item)) {
                CaptureProvider.discard(activity, item.uri);
            }
        }
    }

    private final class ActiveCapture {
        final String requestId;
        final String html;
        final String cardPath;
        final String cardUrl;
        final int bgColor;
        final int widthCssPx;
        final CaptureCallback callback;

        WebView webView;
        int captureWidthPx;
        int stripHeightPx;
        int totalHeightPx;
        double dpr = 1.0;
        boolean pageFinished;
        boolean finished;
        long pollDeadlineMs;
        Uri targetUri;
        File targetFile;
        StreamingPngWriter writer;
        Bitmap stripBitmap;
        Canvas stripCanvas;
        int[] pixelBuffer;
        int stripIndex;

        ActiveCapture(String requestId, String html, String bgColorHex, int widthCssPx, CaptureCallback callback) {
            this.requestId = requestId;
            this.html = html;
            this.cardPath = "/share-card/" + requestId + ".html";
            this.cardUrl = "https://" + ASSET_HOST + cardPath;
            int parsedBg = Color.WHITE;
            if (bgColorHex != null) {
                try {
                    parsedBg = Color.parseColor(bgColorHex);
                } catch (IllegalArgumentException ignored) {
                    parsedBg = Color.WHITE;
                }
            }
            this.bgColor = parsedBg;
            this.widthCssPx = widthCssPx;
            this.callback = callback;
        }

        void start() {
            DisplayMetrics dm = activity.getResources().getDisplayMetrics();
            int hostWidth = hostFrame.getWidth() > 0 ? hostFrame.getWidth() : dm.widthPixels;
            captureWidthPx = widthCssPx <= 0
                ? hostWidth
                : Math.max(320, Math.min(hostWidth, Math.round(widthCssPx * dm.density)));
            // 3 * densityDpi equals 480 CSS px at every standard Android DPI bucket, avoiding fractional strip offsets.
            stripHeightPx = Math.max(480, 3 * dm.densityDpi);

            webView = new WebView(activity);
            webView.setBackgroundColor(bgColor);
            webView.setVerticalScrollBarEnabled(false);
            webView.setHorizontalScrollBarEnabled(false);
            webView.setFocusable(false);
            webView.setFocusableInTouchMode(false);
            webView.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setTextZoom(100);
            settings.setUseWideViewPort(false);
            settings.setLoadWithOverviewMode(false);
            webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return true;
                }

                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri url = request.getUrl();
                    String scheme = url.getScheme();
                    if ("https".equals(scheme) && ASSET_HOST.equals(url.getHost())
                            && url.getPort() == -1) {
                        if (cardPath.equals(url.getPath())) {
                            Map<String, String> headers = Maps.of(
                                "Cache-Control", "no-store",
                                "Content-Security-Policy", SHARE_CARD_CSP
                            );
                            return new WebResourceResponse("text/html", "UTF-8", 200, "OK", headers,
                                new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
                        }
                        return assetResolver.resolveBundledAsset(request);
                    }
                    if ("https".equals(scheme) || "data".equals(scheme)) {
                        return null;
                    }
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                        Maps.of(), new ByteArrayInputStream(new byte[0]));
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    if (finished || pageFinished || !cardUrl.equals(url)) return;
                    pageFinished = true;
                    triggerMetricsCheck();
                }
            });
            hostFrame.addView(webView, 0, new FrameLayout.LayoutParams(captureWidthPx, stripHeightPx));
            webView.loadUrl(cardUrl);
        }

        private void triggerMetricsCheck() {
            if (finished || webView == null) return;
            pollDeadlineMs = SystemClock.uptimeMillis() + METRICS_TIMEOUT_MS;
            String script =
                "(function(){"
                + "var d=document,w=window;"
                + "w.__dsShareMetrics=null;"
                + "var start=Date.now();"
                + "var imgs=Array.prototype.slice.call(d.images||[]);"
                + "function imgsReady(){"
                + "  for(var i=0;i<imgs.length;i++){if(!imgs[i].complete)return Date.now()-start>2500;}"
                + "  return true;"
                + "}"
                + "function finish(){"
                + "  var stage=d.getElementById('share-stage');"
                + "  if(!stage){w.__dsShareMetrics={error:'no_stage'};return;}"
                + "  var h=Math.ceil(stage.getBoundingClientRect().height);"
                + "  w.__dsShareMetrics={h:h,dpr:w.devicePixelRatio||1};"
                + "}"
                + "function waitImgs(){"
                + "  if(imgsReady()){requestAnimationFrame(function(){requestAnimationFrame(finish);});}"
                + "  else{setTimeout(waitImgs,30);}"
                + "}"
                + "var f=d.fonts&&d.fonts.ready;"
                + "if(f&&f.then){Promise.race([f,new Promise(function(r){setTimeout(r,2500);})]).then(waitImgs,waitImgs);}"
                + "else{waitImgs();}"
                + "})()";
            webView.evaluateJavascript(script, v -> pollMetrics());
        }

        private void pollMetrics() {
            if (finished || webView == null) return;
            if (SystemClock.uptimeMillis() > pollDeadlineMs) {
                fail("timeout");
                return;
            }
            webView.evaluateJavascript("window.__dsShareMetrics?JSON.stringify(window.__dsShareMetrics):null", value -> {
                if (finished || webView == null) return;
                JSONObject parsed = parseJsJsonObject(value);
                if (parsed == null) {
                    mainHandler.postDelayed(this::pollMetrics, METRICS_POLL_MS);
                    return;
                }
                if (parsed.has("error")) {
                    fail(parsed.optString("error", "failed"));
                    return;
                }
                double heightCss = parsed.optDouble("h", 0);
                double deviceDpr = parsed.optDouble("dpr", 1.0);
                if (heightCss <= 0 || deviceDpr <= 0) {
                    fail("empty");
                    return;
                }
                dpr = deviceDpr;
                totalHeightPx = Math.max(1, (int) Math.ceil(heightCss * dpr));
                if (totalHeightPx > MAX_HEIGHT_PX) {
                    fail("too_tall");
                    return;
                }
                beginEncoding();
            });
        }

        private void beginEncoding() {
            if (finished || webView == null) return;
            try {
                targetUri = CaptureProvider.createPng(activity);
                targetFile = CaptureProvider.resolveFile(activity, targetUri);
                writer = new StreamingPngWriter(targetFile, captureWidthPx, totalHeightPx);
                stripBitmap = Bitmap.createBitmap(captureWidthPx, stripHeightPx, Bitmap.Config.ARGB_8888);
                stripCanvas = new Canvas(stripBitmap);
                pixelBuffer = new int[captureWidthPx * stripHeightPx];
            } catch (IOException | OutOfMemoryError | RuntimeException error) {
                fail("init_failed");
                return;
            }
            captureStrip(0);
        }

        private void captureStrip(int yPx) {
            if (finished || webView == null || destroyed || activity.isFinishing() || activity.isDestroyed()) {
                abort("aborted");
                return;
            }
            if (yPx >= totalHeightPx) {
                finishCapture();
                return;
            }
            int currentStrip = ++stripIndex;
            int rows = Math.min(stripHeightPx, totalHeightPx - yPx);
            double topCss = -(yPx / dpr);
            String moveScript =
                "(function(){var s=document.getElementById('share-stage');"
                + "if(s){s.style.top='" + topCss + "px';void s.offsetHeight;}})()";
            webView.evaluateJavascript(moveScript, v -> {
                if (finished || webView == null) return;
                final boolean[] visualDone = {false};
                Runnable timeoutTask = () -> {
                    if (!visualDone[0]) {
                        visualDone[0] = true;
                        drawAndEncodeStrip(yPx, rows);
                    }
                };
                mainHandler.postDelayed(timeoutTask, STRIP_VISUAL_TIMEOUT_MS);
                webView.postVisualStateCallback(currentStrip, new WebView.VisualStateCallback() {
                    @Override
                    public void onComplete(long requestId) {
                        if (visualDone[0]) return;
                        visualDone[0] = true;
                        mainHandler.removeCallbacks(timeoutTask);
                        drawAndEncodeStrip(yPx, rows);
                    }
                });
            });
        }

        private void drawAndEncodeStrip(int yPx, int rows) {
            if (finished || webView == null || stripBitmap == null || stripCanvas == null) return;
            stripCanvas.drawColor(bgColor);
            webView.draw(stripCanvas);
            stripBitmap.getPixels(pixelBuffer, 0, captureWidthPx, 0, 0, captureWidthPx, rows);
            StreamingPngWriter pngWriter = writer;
            executor.execute(() -> {
                if (finished || pngWriter == null) return;
                try {
                    pngWriter.writeRows(pixelBuffer, captureWidthPx, rows);
                    mainHandler.post(() -> captureStrip(yPx + stripHeightPx));
                } catch (IOException error) {
                    mainHandler.post(() -> fail("encode_failed"));
                }
            });
        }

        private void finishCapture() {
            StreamingPngWriter pngWriter = writer;
            writer = null;
            executor.execute(() -> {
                boolean closedOk = false;
                if (pngWriter != null) {
                    try {
                        pngWriter.finish();
                        closedOk = true;
                    } catch (IOException ignored) {
                        closedOk = false;
                    }
                }
                final boolean ok = closedOk && !finished;
                mainHandler.post(() -> {
                    if (finished) return;
                    if (!ok || targetFile == null || targetUri == null) {
                        fail("encode_failed");
                        return;
                    }
                    String token = "share-" + tokenSequence.incrementAndGet();
                    previews.put(token, new CapturedImage(targetFile, targetUri));
                    targetUri = null;
                    targetFile = null;
                    cleanupResources();
                    if (active == this) active = null;
                    finished = true;
                    callback.onComplete(true, token, captureWidthPx, totalHeightPx, null);
                });
            });
        }

        private void fail(String error) {
            if (finished) return;
            finished = true;
            if (active == this) active = null;
            cleanupResources();
            callback.onComplete(false, null, 0, 0, error);
        }

        void abort(String reason) {
            if (finished) return;
            finished = true;
            cleanupResources();
            callback.onComplete(false, null, 0, 0, reason);
        }

        private void cleanupResources() {
            StreamingPngWriter pendingWriter = writer;
            writer = null;
            if (pendingWriter != null) {
                executor.execute(pendingWriter::abort);
            }
            if (targetUri != null) {
                CaptureProvider.discard(activity, targetUri);
                targetUri = null;
                targetFile = null;
            }
            if (stripBitmap != null) {
                stripBitmap.recycle();
                stripBitmap = null;
                stripCanvas = null;
            }
            pixelBuffer = null;
            if (webView != null) {
                hostFrame.removeView(webView);
                webView.destroy();
                webView = null;
            }
        }
    }

    private static JSONObject parseJsJsonObject(String value) {
        if (value == null || "null".equals(value)) return null;
        try {
            Object decoded = new JSONTokener(value).nextValue();
            if (decoded instanceof String str && !"null".equals(str)) {
                return new JSONObject(str);
            }
            if (decoded instanceof JSONObject obj) {
                return obj;
            }
        } catch (JSONException ignored) {
            // Incomplete or non-object value; caller will continue polling.
        }
        return null;
    }
}
