import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {busBoxes,frameBus,readSingleBus,signBand,mapSignLine} from '../src/services/busFrames.js';
import {literalRouteCandidates} from '../src/services/nativeRouteSelection.js';

const history=JSON.parse(readFileSync(new URL('./fixtures/recognition-history.json',import.meta.url)));
for(const {bug,text,routes} of history) test(bug,()=>assert.deepEqual(literalRouteCandidates(text),routes));
const frame={width:1280,height:720};
const input={width:320,height:180,getContext:()=>({drawImage(){}})};
const bus={class:'bus',score:.82,bbox:[210,24,70,108]};
const truck={...bus,class:'truck'};
const detect=predictions=>({load:async()=>{},detect:async()=>predictions});

test('same-frame vehicle gate skips OCR on a number alone, a truck, weak bus or two buses',async()=>{
  for(const predictions of [[],[truck],[{...bus,score:.54}],[bus,{...bus,bbox:[10,3,90,100]}]]){
    let calls=0;
    await readSingleBus(detect(predictions),frame,input,()=>true,()=>{calls++;});
    assert.equal(calls,0);
  }
});

test('only the off-centre roof sign reaches OCR; boxes in the log map back to source pixels',async t=>{
  const draws=[];
  const canvas={getContext:()=>({drawImage:(...args)=>draws.push(args)})};
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>canvas}});
  t.after(()=>delete globalThis.document);
  let received;
  const scan=await readSingleBus(detect([bus]),frame,input,()=>true,crop=>{received=crop;return 'read';});
  assert.deepEqual(scan.boxes,[[840,96,280,432]]);
  assert.deepEqual(draws[0].slice(0,5),[frame,840,96,280,276]);
  assert.equal(received,canvas);assert.equal(scan.result,'read');
  assert.deepEqual(mapSignLine({x:20,y:8,w:40,h:10},scan.band,{width:140,height:138}),
    {x:880,y:112,w:80,h:20});
});

test('side signs keep the upper window band; off-image and malformed boxes cannot become crops',()=>{
  assert.deepEqual(signBand([20,10,205,100]),{x:20,y:10,w:205,h:64,side:true});
  assert.deepEqual(busBoxes([{...bus,bbox:[-14,-2,30,20]},{...bus,bbox:[350,0,20,30]},
    {...bus,bbox:[0,0,NaN,100]}],input,frame),[[0,0,64,72]]);
});
test('auto framing keeps an off-centre bus visible in portrait and landscape',()=>{
  for(const view of [{width:360,height:620},{width:640,height:320}]){
    const box=[930,100,170,240], f=frameBus(box,frame,view),scale=f.width/frame.width;
    assert.ok(f.left+box[0]*scale>=0);
    assert.ok(f.left+(box[0]+box[2])*scale<=view.width+0.01);
    assert.ok(f.top+box[1]*scale>=0 && f.top+(box[1]+box[3])*scale<=view.height+0.01);
    assert.ok(f.width>view.width);
  }
});
test('a cancelled detector result never opens OCR',async()=>{
  let current=true;
  const model={load:async()=>{},detect:async()=>{current=false;return [bus];}};
  await readSingleBus(model,frame,input,()=>current,()=>assert.fail('stale OCR'));
});
