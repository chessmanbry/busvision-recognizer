import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import jpeg from 'jpeg-js';
import {scanPlan} from '../src/services/scanPlan.js';
import {liftShadows} from '../src/services/busFrames.js';
import {fitsDisplay,bridgeScanLines,runNativePipeline,mapPanelLine} from '../src/services/nativeRecognitionPipeline.js';
import {findLedRegions} from '../src/services/ledRegions.js';
import {ledCanvas} from './fixtures/ledCanvas.js';

test('heat and power restrictions slow search and cap work even during an arrival',()=>{
  assert.ok(scanPlan({empty:9}).delay>scanPlan({empty:1}).delay);
  assert.ok(scanPlan({empty:9,approaching:true}).delay<scanPlan({empty:9}).delay);
  assert.ok(scanPlan({vehicle:true,confirmed:true}).delay>scanPlan({vehicle:true}).delay);
  assert.equal(scanPlan({thermal:2,vehicle:true}).attempts,2);
  assert.equal(scanPlan({lowPower:true}).attempts,2);
  assert.equal(scanPlan({thermal:3,approaching:true}).attempts,1);
  assert.ok(scanPlan({thermal:3,vehicle:true}).delay>scanPlan({vehicle:true}).delay);
  for(const thermal of [4,5,6])assert.deepEqual(scanPlan({thermal,approaching:true}),{pause:true});
});

test('heat budget stops the next OCR before encoding a new image',async t=>{
  const image=ledCanvas(t);
  for(const thermal of [2,3]) {
    let calls=0;
    const maxAttempts=scanPlan({thermal,vehicle:true}).attempts;
    const result=await runNativePipeline(image,{isCurrent:()=>true,maxAttempts,recognize:async()=>{
      calls++;return {width:360,height:160,lines:[]};
    }});
    assert.equal(calls,maxAttempts);
    assert.equal(result.attempted,maxAttempts);
    assert.equal(result.selection.reliable,false);
  }
});

test('low light detector tone curve preserves darkness, alpha, highlights and daylight',()=>{
  const data=new Uint8ClampedArray([16,30,21,255,0,255,4,120]);
  assert.equal(liftShadows(data),true);
  assert.ok(data[0]>16 && data[1]>30 && data[0]<data[1]);
  assert.deepEqual([...data].filter((_,i)=>[3,4,5,7].includes(i)),[255,0,255,120]);
  for(const value of [0,1,106,255]){
    const still=new Uint8ClampedArray([value,value,value,255]);
    assert.equal(liftShadows(still),false);
    assert.deepEqual([...still],[value,value,value,255]);
  }
});

test('bridge short vertical scan gaps only, retain missing columns and long gaps',()=>{
  const width=5,height=80,data=new Uint8ClampedArray(width*height*4).fill(255);
  const index=(x,y)=>4*(x+y*width);
  for(const [x,y] of [[1,8],[1,13],[1,20],[3,10]])data[index(x,y)]=4;
  bridgeScanLines(data,width,height);
  assert.equal(data[index(1,10)],4);
  assert.equal(data[index(1,10)+3],255);
  assert.equal(data[index(1,15)],255);
  assert.equal(data[index(2,10)],255);
});

test('dark amber and white strokes localize while a flat dark frame is rejected',()=>{
  const w=240,h=100;
  for (const rgb of [[75,49,9],[82,82,82]]) {
    const pixels=new Uint8ClampedArray(w*h*4);
    assert.deepEqual(findLedRegions(pixels,w,h),[]);
    for(let x=50;x<90;x+=6)for(let y=28;y<44;y++)for(let i=0;i<2;i++)
      pixels.set([...rgb,255],(y*w+x+i)*4);
    const before=pixels.slice();
    const [panel]=findLedRegions(pixels,w,h,true);
    assert.ok(panel?.gain>1);
    assert.deepEqual(pixels,before);
  }
});

test('rolling display maps restored glyphs to the full source display for review',()=>{
  const line={text:'456',x:0,y:10,w:90,h:45};
  const panel={split:20,x:18,y:25,w:92,h:46};
  const mapped=mapPanelLine(line,{width:100,height:64},panel,.5,.5);
  assert.deepEqual([mapped.x,mapped.y,mapped.w,mapped.h],[36,50,184,92]);
});

test('wrapped LED fixture uses both exposed rows, not a vehicle registration',()=>{
  const {width,height,data}=jpeg.decode(readFileSync(new URL('../test-assets/public-buses/route-605.jpg',import.meta.url)));
  const w=720,h=376, pixels=new Uint8ClampedArray(w*h*4);
  // Include the full roof sign plus body reflections. Test panel localization in isolation.
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const sx=Math.floor((x+.5)*width/w),sy=Math.floor((y+.5)*width/w);
    const p=(sy*width+sx)*4;
    pixels.set(data.subarray(p,p+4),(y*w+x)*4);
  }
  assert.ok(height>h);
  const folded=findLedRegions(pixels,w,h).find(p=>p.split);
  assert.ok(folded && folded.x<240 && folded.x+folded.w>294 && folded.y<60 && folded.y+folded.h>91);
  pixels.fill(0,0,4*w*71);
  assert.ok(!findLedRegions(pixels,w,h).some(p=>p.split));
});


test('overexposed digits remain separate from an adjacent wide destination glyph',()=>{
  const w=250,h=160, pixels=new Uint8ClampedArray(w*h*4);
  for(let y=10;y<52;y++)for(let x=14;x<138;x++) {
    const lit=y>=14 && y<48 && (x<72 && x>=18 && (x-18)%18<13 || x>=79 && x<110);
    pixels.set(lit?[255,252,225,255]:[245,48,57,255],4*(y*w+x));
  }
  const [first]=findLedRegions(pixels,w,h);
  assert.equal(first.digits,3);
  assert.ok(first.x+first.w<79);
  pixels.fill(0);
  assert.equal(findLedRegions(pixels,w,h).length,0);
});

test('a clipped fourth digit needs stronger evidence, genuine four-digit routes remain valid',()=>{
  const line={text:'1234',x:20,w:82,confidence:.68};
  assert.equal(fitsDisplay(line,100,0),false);
  assert.equal(fitsDisplay(line,111,12),false);
  assert.equal(fitsDisplay(line,140,0),true);
  assert.equal(fitsDisplay(line,140,0,3),false);
  assert.equal(fitsDisplay(line,140,0,4),true);
});
