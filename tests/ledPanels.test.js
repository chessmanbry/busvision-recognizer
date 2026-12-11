import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import jpeg from 'jpeg-js';
import {findLedRegions} from '../src/services/ledRegions.js';
import {mapPanelLine,runNativePipeline} from '../src/services/nativeRecognitionPipeline.js';
import {signBand} from '../src/services/busFrames.js';
import {ledCanvas} from './fixtures/ledCanvas.js';

const folder=new URL('../test-assets/public-buses/',import.meta.url);
const fixtures=JSON.parse(readFileSync(new URL('led-panels.json',folder)));
function predict(sample) {
  const bytes=readFileSync(new URL(sample.file,folder));
  if (sample.sha256) assert.equal(createHash('sha256').update(bytes).digest('hex'),sample.sha256);
  const image=jpeg.decode(bytes,{useTArray:true});
  const toPixels=box=>box.map((v,i)=>Math.round(v*(i%2?image.height:image.width)));
  const band=signBand(toPixels(sample.bus));
  const scale=Math.min(1,720/band.w,480/band.h);
  const w=Math.round(band.w*scale),h=Math.round(band.h*scale);
  const pixels=new Uint8ClampedArray(w*h*4);
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    const sx=band.x+Math.floor((x+.5)*band.w/w), sy=band.y+Math.floor((y+.5)*band.h/h);
    const source=4*(sy*image.width+sx);
    pixels.set(image.data.subarray(source,source+4),4*(y*w+x));
  }
  const predicted=findLedRegions(pixels,w,h,band.side).map(p=>[
    band.x+p.x*band.w/w,band.y+p.y*band.h/h,p.w*band.w/w,p.h*band.h/h]);
  return {predicted,truth:toPixels(sample.display)};
}
for (const sample of fixtures) test('real '+sample.view+' LED localization on '+sample.file,()=>{
  const {predicted,truth:[x,y,w,h]}=predict(sample);
  const ious=predicted.map(([px,py,pw,ph])=>{
    const overlap=Math.max(0,Math.min(x+w,px+pw)-Math.max(x,px))*Math.max(0,Math.min(y+h,py+ph)-Math.max(y,py));
    return overlap/(w*h+pw*ph-overlap);
  });
  assert.ok(Math.max(...ious)>=.33, 'panel IoU: '+JSON.stringify({ious,predicted,truth:[x,y,w,h]}));
});

test('unlit windows do not invoke OCR',async t=>{
  const frame=ledCanvas(t,[]);
  const result=await runNativePipeline(frame,{isCurrent:()=>true,recognize:()=>assert.fail('unlit panel reached OCR')});
  assert.equal(result.attempted,0);assert.equal(result.selection.reliable,false);
});
test('tilted and reflected displays retain source coordinates after baseline correction',()=>{
  const line={text:'100',x:20,y:10,w:40,h:16},ocr={width:100,height:40};
  for (const slope of [-.25,.25]) {
    const region={x:30,top:40,w:100,readHeight:40,slope};
    const mapped=mapPanelLine(line,ocr,region,.5,.5);
    assert.equal(mapped.x,100);assert.equal(mapped.w,80);
    assert.equal(mapped.y,2*(50+Math.min(20*slope,60*slope)));
    assert.equal(mapped.h,52);
  }
});
