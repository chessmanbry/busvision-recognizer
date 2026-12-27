// All boxes use upright, unmirrored source pixels. The display transform never feeds the detector.
export function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function cropFrame(frame, {x, y, w, h}) {
  const crop = makeCanvas(w, h);
  crop.getContext('2d').drawImage(frame, x, y, w, h, 0, 0, crop.width, crop.height);
  return crop;
}

export async function freezeVideo(video) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(video); } catch { /* WebViews can lack video bitmap support. */ }
  }
  return cropFrame(video, {x:0, y:0, w:video.videoWidth, h:video.videoHeight});
}

export function busBoxes(predictions, input, frame) {
  const boxes = [];
  for (const p of predictions || []) {
    if (p.class !== 'bus' || !(p.score >= 0.55) || !p.bbox?.every(Number.isFinite)) continue;
    const [x, y, w, h] = p.bbox;
    const left = Math.max(0, Math.round(x * frame.width / input.width));
    const top = Math.max(0, Math.round(y * frame.height / input.height));
    const right = Math.min(frame.width, Math.round((x+w) * frame.width / input.width));
    const bottom = Math.min(frame.height, Math.round((y+h) * frame.height / input.height));
    if (right-left >= 12 && bottom-top >= 12) boxes.push([left, top, right-left, bottom-top]);
  }
  return boxes;
}

// Estimate light on the small detector input. Preserve the original for LED/OCR.
export function liftShadows(rgba) {
  let sum=0, count=0;
  for(let i=0;i<rgba.length;i+=64) {
    sum+=(rgba[i]+2*rgba[i+1]+rgba[i+2])/4;count++;
  }
  const mean=sum/count;
  if(!(mean>3 && mean<53))return false;
  const lut=new Uint8ClampedArray(256), gain=Math.min(2.4,55/mean);
  for(let i=0;i<256;i++)lut[i]=i*gain/(1+(gain-1)*i/255);
  for(let i=0;i<rgba.length;i+=4) {
    rgba[i]=lut[rgba[i]];rgba[i+1]=lut[rgba[i+1]];rgba[i+2]=lut[rgba[i+2]];
  }
  return true;
}

export async function detectBuses(detector, frame, input) {
  const size=detector.name?.startsWith('yolox-s-') ? 320 : Math.min(320,Math.max(frame.width,frame.height));
  const scale=size/Math.max(frame.width,frame.height);
  const w = Math.round(frame.width * scale), h = Math.round(frame.height * scale);
  if (input.width !== w || input.height !== h) { input.width=w; input.height=h; }
  const ctx=input.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(frame,0,0,w,h);
  if(ctx.getImageData) {
    const thumbnail=ctx.getImageData(0,0,w,h);
    if(liftShadows(thumbnail.data))ctx.putImageData(thumbnail,0,0);
  }
  return busBoxes(await detector.detect(input, 8), input, frame);
}

// A distant target can occupy just a few dozen thumbnail pixels. Recheck
// the centre only after a negative full view, without moving the camera.
export function centerWindow(width,height) {
  const w=Math.round(width/3), h=Math.round(height/3);
  return {x:Math.floor((width-w)/2),y:Math.floor((height-h)/2),w,h};
}

export function restoreCenterBox([x,y,w,h],window) {
  if(x<1 || y<1 || x+w>=window.w || y+h>=window.h)return null;
  return [x+window.x,y+window.y,w,h];
}

export async function distantBuses(detector,frame,input) {
  const region=centerWindow(frame.width,frame.height);
  const center=cropFrame(frame,region);
  const data=center.getContext('2d').getImageData(0,0,center.width,center.height).data;
  let high=0,low=255;
  for(let i=1;i<data.length;i+=16) {
    high=Math.max(high,data[i]);
    low=Math.min(low,data[i]);
  }
  if(high-low<24)return [];
  const boxes=await detectBuses(detector,center,input);
  const mapped=boxes.map(box=>restoreCenterBox(box,region));
  return mapped.some(box=>!box) ? [] : mapped;
}

export function signBand([x, y, w, h]) {
  const side = w/h > 1.45;
  // Roof display and upper side windows. The bumper and registration plate stay outside OCR.
  return {x, y, w, h:Math.max(1,Math.round(h*.64)), side};
}

// Both imported photos and replay use exactly the pixels that generated the detection.
export async function readSingleBus(detector, frame, input, current, read) {
  await detector.load();
  if (!current()) return null;
  const boxes = await detectBuses(detector, frame, input);
  if (!current() || boxes.length !== 1) return {boxes};
  const band = signBand(boxes[0]);
  const crop = cropFrame(frame, band);
  return {boxes, band, crop, result:await read(crop, band.side)};
}

export function frameBus(box, frame, view) {
  const [x,y,w,h] = box;
  const fit = Math.max(view.width/frame.width, view.height/frame.height);
  const scale = Math.min(fit*4, view.width*0.84/w, view.height*0.70/h);
  const width = frame.width*scale, height = frame.height*scale;
  const offset = (center, length, viewport) => length <= viewport ? (viewport-length)/2 :
    Math.min(0, Math.max(viewport-length, viewport/2-center*scale));
  return {width, height, left:offset(x+w/2,width,view.width), top:offset(y+h/2,height,view.height)};
}

export function mapSignLine(line, band, result) {
  return {...line, x:band.x+line.x*band.w/result.width, y:band.y+line.y*band.h/result.height,
    w:line.w*band.w/result.width, h:line.h*band.h/result.height};
}
