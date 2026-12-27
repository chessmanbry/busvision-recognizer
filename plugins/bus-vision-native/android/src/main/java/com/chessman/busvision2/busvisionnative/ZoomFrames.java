package com.chessman.busvision2.busvisionnative;

import android.util.Range;
import androidx.camera.camera2.interop.Camera2CameraControl;
import androidx.camera.camera2.interop.Camera2CameraInfo;
import androidx.camera.camera2.interop.CaptureRequestOptions;
import java.util.concurrent.atomic.AtomicBoolean;
import android.hardware.camera2.*;
import android.util.Base64;
import android.util.Size;
import androidx.camera.camera2.interop.Camera2Interop;
import androidx.camera.core.*;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.LifecycleOwner;
import com.getcapacitor.*;
import java.util.concurrent.*;

final class ZoomFrames {
    private final android.app.Activity activity;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Executor main;
    private final android.os.PowerManager power;
    private ProcessCameraProvider provider;
    private Camera camera;
    private volatile long displayed;
    private Preview preview;
    private androidx.camera.view.PreviewView view;
    void layout(PluginCall call){
        if(view==null){call.resolve();return;}
        int parentWidth=((android.view.View)view.getParent()).getWidth();
        float scale=parentWidth/Math.max(1f,call.getFloat("viewport",1f));
        var lp=new android.widget.FrameLayout.LayoutParams(Math.round(scale*call.getFloat("width",1f)),Math.round(scale*call.getFloat("height",1f)));
        lp.leftMargin=Math.round(scale*call.getFloat("x",0f));lp.topMargin=Math.round(scale*call.getFloat("y",0f));
        view.setLayoutParams(lp);
        float extension=call.getFloat("extension",1f);
        view.setScaleX(Boolean.TRUE.equals(call.getBoolean("mirror",false))?-extension:extension);
        view.setScaleY(extension);call.resolve();
    }
    private ImageAnalysis analysis;
    private volatile JSObject latest;
    private volatile String lens = "";
    private volatile float focalMm, actualRatio=1f;
    private volatile long generation;
    private volatile String session="";
    private final AtomicBoolean requested=new AtomicBoolean();
    private final AtomicBoolean searchRequested=new AtomicBoolean();
    private final SearchImage searchImage=new SearchImage(), previewImage=new SearchImage();
    private volatile JSObject latestSearch;
    private volatile long autoTime, actualTime, lastAutoAt;
    private volatile int autoIso, frameBytes;
    private static long now(){return android.os.SystemClock.elapsedRealtime();}
    boolean owns(PluginCall call){return !session.isEmpty() && session.equals(call.getString("session"));}
    void exposure(PluginCall call){
        if(camera==null || !owns(call)){call.reject("camera closed");return;}
        var control=Camera2CameraControl.from(camera.getCameraControl());
        String mode=call.getString("mode","auto");
        var info=Camera2CameraInfo.from(camera.getCameraInfo());
        Range<Long> times=info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE);
        Range<Integer> isos=info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE);
        int[] capabilities=info.getCameraCharacteristic(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES);
        boolean manual=capabilities!=null && java.util.Arrays.stream(capabilities)
            .anyMatch(c->c==CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_MANUAL_SENSOR);
        long metered=autoTime;
        // At high gain a forced fast shutter can underexpose both the bus and the sign.
        boolean dark=metered>=12_000_000L && autoIso>=400;
        long target=mode.equals("flicker") ? 8_333_333L : dark ? Math.min(16_666_667L,metered) : Math.min(4_000_000L,metered);
        var options=new CaptureRequestOptions.Builder();
        if (!mode.equals("auto") && manual && times!=null && isos!=null && metered>0 && autoIso>0 &&
                now()-lastAutoAt<6000 && target>0) {
            long time=times.clamp(target);
            long iso=Math.round(autoIso*(double)metered/time);
            if (iso<=isos.getUpper()) {
                options.setCaptureRequestOption(CaptureRequest.CONTROL_AE_MODE,CaptureRequest.CONTROL_AE_MODE_OFF);
                options.setCaptureRequestOption(CaptureRequest.SENSOR_EXPOSURE_TIME,time);
                options.setCaptureRequestOption(CaptureRequest.SENSOR_SENSITIVITY,isos.clamp((int)iso));
            }
        }
        var task=control.setCaptureRequestOptions(options.build());
        task.addListener(()->{try{task.get();call.resolve();}catch(Exception e){
            if(owns(call)) control.clearCaptureRequestOptions();
            call.reject("camera exposure unavailable",e);
        }},main);
    }

    private JSObject packet(SearchImage image,boolean small){
        byte[] bytes=image.jpeg(small);
        JSObject data=new JSObject();
        data.put("jpeg",Base64.encodeToString(bytes,Base64.NO_WRAP));data.put("rotation",image.rotation);
        data.put("displayed",displayed);data.put("seq",image.seq);data.put("lens",lens);data.put("focalMm",focalMm);data.put("zoomRatio",actualRatio);
        if(small && power!=null) {
            data.put("lowPower",power.isPowerSaveMode());
            if(android.os.Build.VERSION.SDK_INT>=29) data.put("thermal",power.getCurrentThermalStatus());
        }
        frameBytes=bytes.length;
        return data;
    }
    ZoomFrames(android.app.Activity activity) {
        this.activity=activity;
        power=(android.os.PowerManager)activity.getSystemService(android.content.Context.POWER_SERVICE);
        main=ContextCompat.getMainExecutor(activity);
    }
    // Relative field of view, not a promise that Camera2 will switch lenses.
    private static float magnification(CameraCharacteristics c){
        float[] focal=c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
        var sensor=c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
        return focal==null || focal.length==0 || sensor==null || sensor.getWidth()<=0
            ? 0 : focal[0]/sensor.getWidth();
    }
    private JSArray opticalStops(){
        JSArray stops=new JSArray();
        if(android.os.Build.VERSION.SDK_INT<29)return stops;
        try{
            CameraManager manager=activity.getSystemService(CameraManager.class);
            String id=Camera2CameraInfo.from(camera.getCameraInfo()).getCameraId();
            var logical=manager.getCameraCharacteristics(id);
            float main=magnification(logical);
            if(main>0)for(String lensId:logical.getPhysicalCameraIds()){
                float step=magnification(manager.getCameraCharacteristics(lensId))/main;
                if(step>=1.3f && step<=10.2f){
                    int rounded=Math.round(step);
                    stops.put(Math.abs(rounded-step)<.2f ? rounded : step);
                }
            }
        }catch(CameraAccessException | org.json.JSONException | RuntimeException ignored){ /* Only wide/main available. */ }
        return stops;
    }
    void start(PluginCall call) {
        stop();
        session=call.getString("session","");
        if(session.isEmpty()){call.reject("camera session required");return;}
        long request=generation;
        var future=ProcessCameraProvider.getInstance(activity);
        future.addListener(()->{
            if(request!=generation){call.reject("camera cancelled");return;}
            try {
                provider=future.get();
                // Some devices negotiated a 2736-square analysis buffer alongside Preview.
                // Bound JPEG processing while leaving the native Preview surface unconstrained.
                var selector=new androidx.camera.core.resolutionselector.ResolutionSelector.Builder()
                    .setResolutionFilter((sizes,rotation)->{
                        var limited=new java.util.ArrayList<Size>();
                        for(Size size:sizes) if(size.getWidth()*size.getHeight()<=1920*1080)limited.add(size);
                        limited.sort((a,b)->Integer.compare(b.getWidth()*b.getHeight(),a.getWidth()*a.getHeight()));
                        return limited.isEmpty()?sizes:limited;
                    }).build();
                var builder=new ImageAnalysis.Builder().setResolutionSelector(selector)
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST);
                new Camera2Interop.Extender<>(builder).setSessionCaptureCallback(new CameraCaptureSession.CaptureCallback(){
                    @Override public void onCaptureCompleted(CameraCaptureSession session,CaptureRequest req,TotalCaptureResult result){
                        if(request!=generation)return;
                        Long time=result.get(CaptureResult.SENSOR_EXPOSURE_TIME);
                        Integer iso=result.get(CaptureResult.SENSOR_SENSITIVITY);
                        Float focal=result.get(CaptureResult.LENS_FOCAL_LENGTH);
                        if(focal!=null) focalMm=focal;
                        if(android.os.Build.VERSION.SDK_INT>=30){
                            Float ratio=result.get(CaptureResult.CONTROL_ZOOM_RATIO);
                            if(ratio!=null)actualRatio=ratio;
                        }
                        if(time!=null) actualTime=time;
                        if(time!=null && iso!=null && !Integer.valueOf(CaptureRequest.CONTROL_AE_MODE_OFF)
                                .equals(result.get(CaptureResult.CONTROL_AE_MODE))){
                            autoIso=iso;autoTime=time;lastAutoAt=now();
                        }
                        if(android.os.Build.VERSION.SDK_INT>=29){
                            String id=result.get(CaptureResult.LOGICAL_MULTI_CAMERA_ACTIVE_PHYSICAL_ID);
                            if(id!=null) lens=id;
                        }
                    }
                });
                analysis=builder.build();
                analysis.setTargetRotation(activity.getWindowManager().getDefaultDisplay().getRotation());
                view=NativeCameraHost.getInstance().previewSurface();
                view.setScaleType(androidx.camera.view.PreviewView.ScaleType.FIT_CENTER);
                displayed=0;view.setFrameUpdateListener(main,timestamp->displayed++);
                preview=new Preview.Builder().setTargetFrameRate(new Range<>(15,20)).build();
                preview.setSurfaceProvider(view.getSurfaceProvider());
                camera=provider.bindToLifecycle((LifecycleOwner)activity,CameraSelector.DEFAULT_BACK_CAMERA,preview,analysis);
                analysis.setAnalyzer(worker,new ImageAnalysis.Analyzer(){
                    @Override public void analyze(ImageProxy frame){
                        try {
                            if(request!=generation)return;
                            boolean search=searchRequested.getAndSet(false), full=requested.getAndSet(false);
                            if(!search && !full)return;
                            SearchImage image=search ? searchImage : previewImage;
                            image.read(frame,now());
                            JSObject small=search ? packet(image,true) : null, large=full ? packet(image,false) : null;
                            if(request==generation){if(search)latestSearch=small;if(full)latest=large;}
                        } finally {frame.close();}
                    }
                });
                JSObject info=new JSObject();
                info.put("searchThumbnails",true);
                ZoomState limits=camera.getCameraInfo().getZoomState().getValue();
                float min=limits==null ? 1f : limits.getMinZoomRatio();
                info.put("max",limits==null ? 1f : limits.getMaxZoomRatio());
                info.put("min",min);info.put("lenses",opticalStops());
                var wide=camera.getCameraControl().setZoomRatio(min);
                wide.addListener(()->{
                    if(request!=generation){call.reject("camera cancelled");return;}
                    try{wide.get();info.put("initial",min);}
                    catch(Exception ignored){info.put("initial",1f);}
                    call.resolve(info);
                },main);
            }catch(Exception e){stop();call.reject("camera start failed",e);}
        },main);
    }
    void zoom(float ratio,PluginCall call){
        if(camera==null){call.reject("camera closed");return;}
        ZoomState limits=camera.getCameraInfo().getZoomState().getValue();
        if (!Float.isFinite(ratio) || limits==null){call.reject("Invalid zoom ratio");return;}
        var task=camera.getCameraControl().setZoomRatio(Math.max(limits.getMinZoomRatio(),Math.min(limits.getMaxZoomRatio(),ratio)));
        task.addListener(()->{try{task.get();if(owns(call)){latestSearch=null;latest=null;call.resolve();}else call.reject("camera closed");}catch(Exception e){call.reject("zoom failed",e);}},main);
    }
    void frame(PluginCall call){
        if(!owns(call)){
            // Diagnostic counters are sufficient for the debug device test.
            JSObject stats=new JSObject();stats.put("displayed",displayed);stats.put("lens",lens);
            stats.put("focalMm",focalMm);stats.put("zoomRatio",actualRatio);
            stats.put("bytes",frameBytes);stats.put("exposureNs",actualTime);call.resolve(stats);return;
        }
        Long captured=call.getLong("captured");
        if(captured!=null){
            long request=generation;
            worker.execute(()->{
                if(request!=generation || captured!=searchImage.seq){call.reject("search frame expired");return;}
                JSObject data=packet(searchImage,false);
                if(request==generation)call.resolve(data);else call.reject("camera closed");
            });return;
        }
        boolean search=Boolean.TRUE.equals(call.getBoolean("search",false));
        JSObject f=search ? latestSearch : latest;
        long seq=f==null ? -1 : f.optLong("seq");
        if(f!=null && seq>call.getLong("after",-1L) && now()-seq<400){call.resolve(f);return;}
        (search ? searchRequested : requested).set(true);call.resolve(new JSObject());
    }
    void stop(){
        generation++;session="";requested.set(false);searchRequested.set(false);latestSearch=null;
        if(analysis!=null && provider!=null){
            analysis.clearAnalyzer();
            if(preview!=null)provider.unbind(preview,analysis);else provider.unbind(analysis);
        }
        if(view!=null)view.setFrameUpdateListener(main,null);
        preview=null;view=null;analysis=null;camera=null;latest=null;lens="";
        autoTime=0;lastAutoAt=0;actualTime=0;actualRatio=1f;focalMm=0;autoIso=0;frameBytes=0;
    }
    void destroy(){stop();worker.shutdown();}
}
