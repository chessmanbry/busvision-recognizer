package com.chessman.busvision2.busvisionnative;

import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

final class YoloEngine {
    private static native long open(AssetManager assets);
    private static native float[] run(long handle, Bitmap image);
    private static native void close(long handle);
    private final java.util.concurrent.ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private long net;

    void predict(AssetManager assets, PluginCall call) {
        String encoded = call.getString("image");
        if (encoded == null || encoded.length() > 600000 || !busy.compareAndSet(false,true)) {
            call.reject("Invalid or busy YOLO input");
            return;
        }
        worker.execute(() -> {
            Bitmap image = null;
            JSObject result = new JSObject();
            try {
                if (net == 0) {
                    System.loadLibrary("busvision_yolo");
                    net = open(assets);
                    if (net == 0) throw new IllegalStateException("Model unavailable");
                }
                byte[] data = Base64.decode(encoded, Base64.DEFAULT);
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(data,0,data.length,options);
                if (options.outWidth != 320 || options.outHeight != 320)
                    throw new IllegalArgumentException("Invalid input size");
                options.inJustDecodeBounds = false;
                options.inPreferredConfig = Bitmap.Config.ARGB_8888;
                image = BitmapFactory.decodeByteArray(data,0,data.length,options);
                if (image == null) throw new IllegalArgumentException("Missing pixels");
                float[] rows = run(net,image);
                if (rows == null) throw new IllegalStateException("Inference failed");
                JSArray candidates = new JSArray();
                for (float value: rows) candidates.put(value);
                result.put("rows",candidates);
            } catch (Exception | LinkageError ex) {
                call.reject("YOLOX-S ncnn unavailable");
                return;
            } finally {
                if (image != null) image.recycle();
                busy.set(false);
            }
            call.resolve(result);
        });
    }

    void destroy(){
        worker.execute(() -> { if (net != 0) close(net); net = 0; });
        worker.shutdown();
    }
}
