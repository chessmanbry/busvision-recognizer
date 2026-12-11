import {findLedRegions, lampSignal} from './ledRegions.js';
import {selectNativeRoute} from './nativeRouteSelection.js';
import {makeCanvas} from './busFrames.js';

let worker, sequence=0, idleTimer;
const jobs=new Map();
function closeWorker() {
  worker?.terminate(); worker=null;
  for (const finish of jobs.values()) finish([]);
}

function locateLights(pixels,width,height,sideSign,budget) {
  if (typeof Worker==='undefined') return findLedRegions(pixels,width,height,sideSign);
  clearTimeout(idleTimer);
  if (!worker) {
    worker=new Worker(new URL('./ledRegions.worker.js',import.meta.url),{type:'module'});
    worker.onmessage=({data})=>jobs.get(data.id)?.(data.panels);
    worker.onerror=closeWorker;
  }
  const id=++sequence;
  return new Promise(resolve=>{
    const timer=setTimeout(closeWorker,Math.min(900,Math.max(1,budget)));
    jobs.set(id,panels=>{
      clearTimeout(timer); jobs.delete(id); resolve(panels);
      if (!jobs.size) idleTimer=setTimeout(closeWorker,3000);
    });
    worker.postMessage({id,pixels,width,height,sideSign},[pixels.buffer]);
  });
}

function rectify(image,panel,scaleX,scaleY) {
  const {w,readHeight,slope,top,x}=panel;
  const width=Math.max(32, Math.ceil(32*w/readHeight), Math.round(Math.min(1000, w/scaleX*4, w/readHeight*90)));
  const crop=makeCanvas(width,width*readHeight/w);
  const ctx=crop.getContext('2d',{willReadFrequently:true});
  const sx=crop.width/w, sy=crop.height/readHeight;
  ctx.setTransform(sx*scaleX,-sy*slope*scaleX,0,sy*scaleY,-sx*x,sy*(slope*x-top));
  ctx.drawImage(image,0,0);
  return crop;
}

// Dark ink on a light field joins dim LED dots and removes much of the reflected background.
function enhance(crop,kind) {
  const ctx=crop.getContext('2d'), image=ctx.getImageData(0,0,crop.width,crop.height);
  const d=image.data, histogram=new Uint32Array(256);
  for (let i=0;i<d.length;i+=4) {
    const r=d[i], g=d[i+1], b=d[i+2];
    const value=kind==='white' ? Math.round((r*3+g*6+b)/10) : lampSignal(r,g,b);
    histogram[value]++; d[i]=value;
  }
  const quantile=q=>{
    let count=0;
    for (let v=0;v<256;v++) if ((count+=histogram[v])>=d.length/4*q) return v;
    return 255;
  };
  const low=quantile(.48), gain=255/Math.max(18,quantile(.93)-low);
  for (let i=0;i<d.length;i+=4) d[i]=d[i+1]=d[i+2]=255-(d[i]-low)*gain;
  ctx.putImageData(image,0,0);
}

export function mapPanelLine(line,ocr,panel,scaleX,scaleY) {
  const dx=line.x/ocr.width*panel.w, w=line.w/ocr.width*panel.w;
  const y=panel.top+panel.slope*dx+line.y/ocr.height*panel.readHeight;
  return {...line,source:'led-panel',signY:line.y/ocr.height,signH:line.h/ocr.height,
    x:(panel.x+dx)/scaleX, y:(y+Math.min(0,panel.slope*w))/scaleY,
    w:w/scaleX, h:(line.h/ocr.height*panel.readHeight+Math.abs(panel.slope*w))/scaleY};
}

// Only pixel-localized panels reach OCR. All returned lines refer to the original bus band.
export async function runNativePipeline(image,{recognize,context,isCurrent,budgetMs=12000,sideSign=false}) {
  const deadline=performance.now()+budgetMs;
  const current=()=>{if (!isCurrent()) throw Error('Recognition cancelled');};
  current();
  const scale=Math.min(1,720/image.width,480/image.height);
  const search=makeCanvas(image.width*scale,image.height*scale);
  const ctx=search.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0,search.width,search.height);
  const pixels=ctx.getImageData(0,0,search.width,search.height).data;
  const panels=await locateLights(pixels,search.width,search.height,sideSign,deadline-performance.now());
  current();
  const sx=search.width/image.width, sy=search.height/image.height;
  const lines=[];
  let attempted=0, completed=0, engine='';
  async function read(crop,panel,contrast,pad=0) {
    current();
    if (contrast) enhance(crop,panel.kind);
    const data=crop.toDataURL(contrast?'image/png':'image/jpeg',.95);
    const remaining=deadline-performance.now();
    if (remaining<=0) return;
    let timer;
    try {
      attempted++;
      const result=await Promise.race([recognize(data,isCurrent,remaining),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Recognition time budget reached')),remaining);})]);
      current();
      completed++; engine=result.engine;
      const px=pad*result.width/crop.width, py=pad*result.height/crop.height;
      const content={width:result.width-2*px,height:result.height-2*py};
      for (const line of result.lines) {
        lines.push(mapPanelLine({...line,x:line.x-px,y:line.y-py},content,panel,sx,sy));
      }
    } catch(error) {
      if (!isCurrent() || !/time budget/.test(error.message)) throw error;
    } finally {clearTimeout(timer);}
  }
  const select=()=>selectNativeRoute(lines,image.width,image.height,context,sideSign);
  const candidates=panels.filter(p=>p.score>=panels[0].score*.55);
  const crops=[];
  for (const panel of candidates) {
    if (deadline<=performance.now()) break;
    const crop=rectify(image,panel,sx,sy);
    crops.push({crop,panel});
    await read(crop,panel,false);
  }
  let selection=select();
  if (!selection.reliable && crops.length && deadline-performance.now()>100) {
    // Side displays and condensed route fonts can compress the horizontal gaps between strokes.
    const {crop,panel}=crops[0], pad=12;
    const wide=makeCanvas(crop.width*1.65+2*pad,crop.height+2*pad);
    const ctx=wide.getContext('2d');
    ctx.fillStyle='#101010';ctx.fillRect(0,0,wide.width,wide.height);
    ctx.drawImage(crop,pad,pad,wide.width-2*pad,crop.height);
    await read(wide,panel,false,pad);
    selection=select();
  }
  if (!selection.reliable) for (const {crop,panel} of crops.slice(0,2)) {
    if (deadline-performance.now()<100) break;
    await read(crop,panel,true);
    selection=select();
  }
  current();
  if (!completed && (attempted || candidates.length && deadline<=performance.now())) throw Error('Recognition time budget reached');
  return {width:image.width,height:image.height,engine,lines,selection,attempted,panels:panels.map(p=>({x:p.x/sx,y:p.y/sy,w:p.w/sx,h:p.h/sy}))};
}
