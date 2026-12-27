import {loadBusModel} from '../src/components/vehicleDetector.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {decodeBuses} from '../src/services/yolox.js';
import {zoomQueue,zoomStops,followBus} from '../src/services/autoZoom.js';
import {scanPlan,quietScene} from '../src/services/scanPlan.js';

test('both native FP16 exports ship with the tested model bytes',()=>{
  const models=[
    ['plugins/bus-vision-native/android/src/main/assets/yolox/s.bin','f45b3d4fdef06b4f4d65a2e5ebda84770134b955a273139dd21e29298a80567c'],
    ['plugins/bus-vision-native/android/src/main/assets/yolox/s.param','b9d824db436d216132e5f36f0f0d8d25ea579606f3b0f0397331b85ab27701b9'],
    ['ios/App/App/YOLOXS.mlpackage/Data/com.apple.CoreML/model.mlmodel','9f44b2423f1e0c7b2d6d70aa5ec1f2d142c512ac08b9032abbebd88742ae2c8a'],
    ['ios/App/App/YOLOXS.mlpackage/Data/com.apple.CoreML/weights/weight.bin','38765307f1e2f20864b39e6464499235f4cc8bea1a6b65595aecb4cd6ae658c5']
  ];
  for(const [path,digest] of models) {
    const bytes=readFileSync(new URL('../'+path,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
  }
});

test('sparse YOLOX anchors decode at all three strides and duplicate detections merge',()=>{
  const row=[164,0,0,0,0,.95];
  const raw=[...row, ...row,1600+84,0,0,0,0,.83,2000+43,0,0,0,0,.6];
  const hits=decodeBuses(raw,320,240);
  assert.deepEqual(hits.map(h=>h.bbox),[[28,28,8,8],[56,56,16,16],[80,112,32,32]]);
  assert.equal(decodeBuses(raw,320,240,1).length,1);
  assert.equal(decodeBuses(raw,320,50).length,1);
  for(const invalid of [[9999,0,0,0,0,.95],[164,0,0,0,0,.54],[164,0,0,99,0,.95]]) {
    assert.deepEqual(decodeBuses(invalid,320,180),[]);
  }
  assert.throws(()=>decodeBuses([1],320,180));
});

const stops=zoomStops(.6,20,[3,10,3]);
const follow=(opt={})=>followBus({stops,ratio:.6,box:[42,41,16,18],width:100,height:100,
  count:1,empty:0,at:3000,changedAt:0,thermal:0,...opt});

test('automatic zoom only approaches advertised stops and preserves off-centre field of view',()=>{
  assert.deepEqual(stops,[.6,1,3,10]);
  assert.deepEqual(zoomStops(1,8,[10,NaN,0]),[1]);
  assert.equal(follow({box:null}),.6);
  assert.equal(follow(),1);
  assert.equal(follow({ratio:1}),3);
  assert.equal(follow({ratio:3}),10);
  assert.equal(follow({box:[2,40,18,16]}),.6);
  assert.equal(follow({ratio:1,box:[25,0,20,12]}),.6);
  assert.equal(follow({ratio:3,box:[2,2,96,96]}),1);
  assert.equal(follow({ratio:1,changedAt:2800}),1);
  assert.equal(follow({ratio:1,thermal:3}),1);
  assert.equal(follow({ratio:3,count:2}),.6);
  assert.equal(follow({ratio:3,count:0,box:null,empty:1}),3);
  assert.equal(follow({ratio:3,count:0,box:null,empty:2}),.6);
});

test('manual override supersedes stale lens requests, including in-flight and failed switches',async()=>{
  const actions=[],gate=Promise.withResolvers();
  const queue=zoomQueue(async ratio=>{
    actions.push(ratio);
    if(ratio===1)await gate.promise;
    if(ratio===10)throw Error('unsupported');
  },.6);
  const first=queue.set(1);
  await Promise.resolve();
  const superseded=queue.set(3),manual=queue.set(1.7);
  gate.resolve();
  assert.deepEqual(await Promise.all([first,superseded,manual]),[false,false,true]);
  await assert.rejects(queue.set(10));
  assert.equal(queue.ratio,1.7);
  assert.ok(await queue.set(.6));
  assert.deepEqual(actions,[1,1.7,10,.6]);
});

test('quieter idle scans preserve fast arrival and stop at critical temperature',()=>{
  assert.equal(scanPlan({empty:8}).delay,1100);
  assert.equal(scanPlan({empty:8,lowPower:true}).delay,1450);
  assert.equal(scanPlan({empty:8,approaching:true}).delay,260);
  assert.deepEqual(scanPlan({thermal:4}),{pause:true});
});

test('local movement wakes the detector even at the same average brightness',()=>{
  const a=new Uint8Array(32*32*4).fill(128), b=a.slice();
  assert.equal(quietScene(null,a),false);
  assert.equal(quietScene(a,b),true);
  b[0]=b[4]=200;
  b[8]=b[12]=56;
  assert.equal(quietScene(a,b),false);
});

test('native inference errors fall back once and reuse the same frame on both platforms',async()=>{
  for (const name of ['yolox-s-ncnn','yolox-s-coreml']) {
    let closed=0, backups=0;
    const native={name,detect(){throw Error('unavailable')},dispose(){closed++;}};
    const model=await loadBusModel(()=>native,()=>{
      backups++;
      return {name:'coco-ssd',detect(input,limit){if(!input)throw Error('bad input');return [input,limit];},dispose(){closed++;}};
    });
    const frame={width:320};
    assert.equal(model.name,name);
    assert.deepEqual(await model.detect(frame,8),[frame,8]);
    assert.equal(model.name,'coco-ssd');
    assert.equal(closed,1);
    await assert.rejects(model.detect(null,8),/bad input/);
    assert.equal(backups,1);
    model.dispose();
    assert.equal(closed,2);
  }
});

import {centerWindow,restoreCenterBox} from '../src/services/busFrames.js';
import {panelPriority} from '../src/services/ledRegions.js';

test('thin fragments of lower trim no longer outrank the real panel on a dim oblique bus',()=>{
  const letter={y:20,h:49,score:13.43};
  const trim=[{y:214,h:9,score:17.68},{y:217,h:10,score:15.69},{y:212,h:12,score:13.83}];
  const rank=p=>p.score*panelPriority(p,238,true);
  assert.ok(trim.every(p=>rank(p)<rank(letter)));
  assert.equal(panelPriority({y:194,h:38},238,true),1);
  assert.equal(panelPriority({y:14,h:16},238,true),1);
});

test('a second look at centre maps the entire bus back to the original field of view',()=>{
  const region=centerWindow(180,320);
  assert.deepEqual(region,{x:60,y:106,w:60,h:107});
  assert.deepEqual(restoreCenterBox([16,44,28,18],region),[76,150,28,18]);
  for(const box of [[0,4,21,13],[4,0,28,22],[12,7,48,23],[14,83,30,24]])
    assert.equal(restoreCenterBox(box,region),null);
});
