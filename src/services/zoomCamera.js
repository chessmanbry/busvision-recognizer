import {zoomQueue,zoomStops} from './autoZoom.js';
import {registerPlugin} from '@capacitor/core';
const native=registerPlugin('BusVisionNative');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function openZoomCamera(current) {
  const session=crypto.randomUUID();
  const {min=1,max,initial=1,searchThumbnails,lenses=[]}=await native.startZoomCamera({session});
  const canvas=document.createElement('canvas'), thumb=document.createElement('canvas');
  let searchSeq=-1, thermal=0, lowPower=false;
  let seq=-1, stream, stopped=false, extension=1, pending, lens='', burstUntil=0, burstTimer;
  const wide=Math.ceil(min*10-.00001)/10;
  const stops=zoomStops(wide,max,lenses);
  const zoom=zoomQueue(async value=>{
    if(stopped || !current())throw Error('Camera closed');
    const hw=Math.max(min,Math.min(max,value));
    await native.setCameraRatio({session,ratio:hw});
    extension=Math.max(1,value/hw);
    // Let the new optical path and exposure settle before taking another sample.
    await pause(260);
  },initial);
  async function paint(search=false,captured=null){
    // An OCR snapshot must not be overwritten by a field recording burst.
    const target=search ? thumb : captured==null ? canvas : document.createElement('canvas');
    for(let n=0;n<30 && current() && !stopped;n++){
      const after=search?searchSeq:seq;
      const f=await native.zoomFrame({session,after,search,...(captured==null?{}:{captured})});
      if (!current() || stopped) break;
      if (!f.jpeg || (captured==null && f.seq===after)) {await pause(35);continue;}
      const img=new Image();img.src='data:image/jpeg;base64,'+f.jpeg;
      await img.decode();
      if (!current() || stopped) break;
      const sideways=f.rotation%180!==0;
      const w=sideways?img.height:img.width,h=sideways?img.width:img.height;
      if(target.width!==w || target.height!==h){target.width=w;target.height=h;}
      const ctx=target.getContext('2d');
      ctx.save();ctx.translate(w/2,h/2);ctx.rotate(f.rotation*Math.PI/180);
      ctx.scale(extension,extension);ctx.drawImage(img,-img.width/2,-img.height/2);ctx.restore();
      if(search) {
        searchSeq=f.seq;thermal=f.thermal??0;lowPower=!!f.lowPower;
      } else if(captured==null) seq=f.seq;
      lens=f.lens;
      return target;
    }
    throw Error('No fresh camera frame');
  }
  function refresh(){
    pending ??= paint().finally(()=>{pending=null;});
    return pending;
  }
  async function recordFrames(){
    try {await refresh();} catch { /* A cancelled session ends the clip sampling loop. */ }
    if (!stopped && current() && Date.now()<burstUntil) burstTimer=setTimeout(recordFrames,110);
  }
  function close(){
    stopped=true;clearTimeout(burstTimer);
    stream?.getTracks().forEach(t=>t.stop());
    return native.stopZoomCamera({session}).catch(()=>{});
  }
  try{
    if(initial<1 && initial!==wide)await zoom.set(wide);
    await refresh();
    stream=canvas.captureStream(15);
    // Publish a frame after attaching the capture track, even on WebViews with lazy video startup.
    void refresh().catch(()=>{});
    return {stream,min:wide,initial:zoom.ratio,max,stops,close,refresh,get sequence(){return seq;},get lens(){return lens;},
      get ratio(){return zoom.ratio;},
      get version(){return zoom.version;},
      async search(){
        const version=await zoom.ready();
        if(!searchThumbnails){const image=await refresh();return {version,image,id:seq,full:()=>image};}
        const image=await paint(true),id=searchSeq;
        return {version,image,id,thermal,lowPower,full:()=>paint(false,id)};
      },
      burst(){if(Date.now()>=burstUntil){burstUntil=Date.now()+2700;void recordFrames();}},
      layout:options=>native.layoutZoomPreview({...options,session}),
      exposure:mode=>native.setLedExposure({session,mode}),
      zoom:value=>zoom.set(value)};
  }catch(e){close();throw e;}
}
