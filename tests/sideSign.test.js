import test from 'node:test';
import assert from 'node:assert/strict';
import {findLedRegions,lampSignal} from '../src/services/ledRegions.js';
import {selectNativeRoute} from '../src/services/nativeRouteSelection.js';
test('side bus crop searches below the normal front-sign band',()=>{
 const W=200,H=120, pixels=new Uint8ClampedArray(W*H*4);
 for(let x=70;x<92;x+=7)for(let y=90;y<103;y++)for(let k=0;k<3;k++)pixels[(W*y+x+k)*4]=255;
 assert.equal(findLedRegions(pixels,W,H).length,0);
 assert.ok(findLedRegions(pixels,W,H,true).length);
 const line={text:'941',x:70,y:90,w:22,h:13,confidence:.9,source:'led-contrast'};
 assert.equal(selectNativeRoute([line],W,H,null).reliable,false);
 assert.equal(selectNativeRoute([line],W,H,null,true).reliable,true);
});

test('amber strokes survive preprocessing while neutral paint and reflections stay out',()=>{
 const w=200,h=120,pixels=new Uint8ClampedArray(w*h*4);
 for(let x=64;x<86;x+=7)for(let y=14;y<28;y++)for(let k=0;k<3;k++)
   pixels.set([218,190,46,255],(w*y+x+k)*4);
 assert.ok(findLedRegions(pixels,w,h).length);
 assert.ok(lampSignal(218,190,46)>100);
 assert.equal(lampSignal(220,220,220),0);
});
