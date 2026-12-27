package com.chessman.busvision2.busvisionnative;

import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import androidx.camera.core.ImageProxy;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

/** Worker-owned sensor image. Keep the full pixels for OCR, send only a thumbnail for detection. */
final class SearchImage {
    private byte[] pixels, thumbnail;
    private int width, height;
    long seq;
    int rotation;

    void read(ImageProxy frame, long timestamp) {
        width=frame.getWidth() & ~1;
        height=frame.getHeight() & ~1;
        int area=width*height;
        if (pixels==null || pixels.length!=area*3/2) pixels=new byte[area*3/2];
        var planes=frame.getPlanes();
        ByteBuffer y=planes[0].getBuffer().duplicate();
        int yStart=y.position();
        if(planes[0].getRowStride()==width)y.get(pixels,0,area);
        else for (int row=0;row<height;row++) {
            y.position(yStart+row*planes[0].getRowStride());
            y.get(pixels,row*width,width);
        }
        // CameraX delivers YUV_420_888 directly. Only pack requested frames.
        // For shared VU storage check the actual overlap before a bulk copy.
        ByteBuffer v=planes[2].getBuffer().duplicate(), u=planes[1].getBuffer().duplicate();
        int vStart=v.position(), uStart=u.position();
        boolean interleaved=planes[2].getPixelStride()==2 && planes[1].getPixelStride()==2 &&
            planes[1].getRowStride()==planes[2].getRowStride() && v.remaining()==u.remaining() &&
            v.remaining()>1 && v.duplicate().position(vStart+1).equals(u.duplicate().limit(u.limit()-1));
        for (int row=0;row<height/2;row++) {
            int offset=area+row*width, start=vStart+row*planes[2].getRowStride();
            if (interleaved && start+width<=v.limit()) {
                v.position(start);
                v.get(pixels,offset,width);
            } else {
                for (int col=0;col<width/2;col++) {
                    pixels[offset+2*col]=v.get(start+col*planes[2].getPixelStride());
                    pixels[offset+2*col+1]=u.get(uStart+row*planes[1].getRowStride()+col*planes[1].getPixelStride());
                }
            }
        }
        rotation=frame.getImageInfo().getRotationDegrees();seq=timestamp;
    }

    byte[] jpeg(boolean small) {
        int w=width,h=height;
        byte[] data=pixels;
        if (small && Math.max(w,h)>320) {
            double scale=320.0/Math.max(w,h);
            w=Math.max(2,(int)(width*scale) & ~1);
            h=Math.max(2,(int)(height*scale) & ~1);
            if(thumbnail==null || thumbnail.length!=w*h*3/2)thumbnail=new byte[w*h*3/2];
            data=thumbnail;
            for (int y=0;y<h;y++) for (int x=0;x<w;x++)
                data[y*w+x]=pixels[(y*height/h)*width+x*width/w];
            for (int y=0;y<h/2;y++) for (int x=0;x<w;x+=2) {
                int src=width*height+(y*height/h)*width+((x*width/w)&~1);
                int dest=w*h+y*w+x;
                data[dest]=pixels[src];data[dest+1]=pixels[src+1];
            }
        }
        var out=new ByteArrayOutputStream(w*h/5);
        new YuvImage(data,ImageFormat.NV21,w,h,null).compressToJpeg(new Rect(0,0,w,h),small ? 78 : 90,out);
        return out.toByteArray();
    }
}
