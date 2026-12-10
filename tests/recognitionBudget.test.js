import test from 'node:test';
import assert from 'node:assert/strict';
import {runNativePipeline} from '../src/services/nativeRecognitionPipeline.js';

// Two separated red LED groups exercise the actual fallback loop and coordinate transform.
function signFixture(t) {
  const W=360,H=160, pixels=new Uint8ClampedArray(W*H*4);
  for(const [x,y] of [[60,16],[220,64]]) for(let k=0;k<3;k++)
    for(let i=0;i<3;i++) for(let j=0;j<15;j++) pixels[4*((y+j)*W+x+i+7*k)]=255;
  const canvas=()=>({width:W,height:H,toDataURL:()=> 'crop',
    getContext:()=>({drawImage(){},getImageData:()=>({data:pixels.slice()}),putImageData(){}})});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:canvas}});
  t.after(()=>delete globalThis.document);
  return canvas();
}
const clean={width:360,height:160,lines:[{text:'932',x:20,y:12,w:80,h:25,confidence:.95}]};
test('all sign candidates receive the remaining time from one deadline',async t=>{
 const frame=signFixture(t),budgets=[];
 const result=await runNativePipeline(frame,{isCurrent:()=>true,budgetMs:1000,recognize:async(_data,_current,budget)=>{
   budgets.push(budget);await new Promise(r=>setTimeout(r,12));return {...clean,lines:[]};
 }});
 assert.equal(result.attempted,3);assert.ok(budgets[0]>budgets[1] && budgets[1]>budgets[2]);
});
test('later OCR time budget exhaustion preserves an earlier reliable sign reading',async t=>{
 const frame=signFixture(t);let n=0;
 const result=await runNativePipeline(frame,{isCurrent:()=>true,recognize:async()=>{
   if(++n===1)return {...clean,lines:[]};
   if(n===2)return clean;
   throw Error('Recognition time budget reached');
 }});
 assert.equal(result.selection.best.route,'932');assert.equal(result.selection.reliable,true);
});
test('station mismatch cannot rewrite 332 to 932 anywhere in the crop pipeline',async t=>{
 const frame=signFixture(t);
 const result=await runNativePipeline(frame,{isCurrent:()=>true,context:{routes:['932']},
   recognize:async()=>({...clean,lines:[{...clean.lines[0],text:'332'}]})});
 assert.equal(result.selection.best,undefined);assert.ok(result.selection.rejected.includes('332'));
});
