import test from 'node:test';
import assert from 'node:assert/strict';
import {loadPhotoFrame} from '../src/services/photoFrame.js';

test('gallery and camera decode once; only oversized photos allocate a bounded canvas',async t=>{
  let w=614,h=461,decodes=0,draws=0;
  class FixtureImage {
    naturalWidth=w;naturalHeight=h;
    async decode(){
      decodes++;
      if (this.src === 'expired-uri') throw new Error('URI permission expired');
    }
  }
  globalThis.Image=FixtureImage;
  globalThis.document={createElement:()=>({getContext:()=>({drawImage(){draws++;}})})};
  t.after(()=>{delete globalThis.Image;delete globalThis.document;});
  assert.ok(await loadPhotoFrame({webPath:'small-208'}) instanceof FixtureImage);
  assert.equal(decodes,1);assert.equal(draws,0);
  w=3072;h=2304;
  const large=await loadPhotoFrame({dataUrl:'large-605'});
  assert.deepEqual([large.width,large.height],[1600,1200]);
  assert.equal(decodes,2);assert.equal(draws,1);
  await assert.rejects(loadPhotoFrame({}),/圖片/);
  w=614;h=461;
  const fallback=await loadPhotoFrame({webPath:'expired-uri',dataUrl:'backup'});
  assert.equal(fallback.src,'backup');
  const media=await loadPhotoFrame({uri:'file:///temporary/bus.jpg'});
  assert.equal(media.src,'file:///temporary/bus.jpg');
  await assert.rejects(loadPhotoFrame({webPath:'expired-uri'}),/expired/);
});
