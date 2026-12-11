import test from 'node:test';
import assert from 'node:assert/strict';
import {runNativePipeline} from '../src/services/nativeRecognitionPipeline.js';

import {ledCanvas} from './fixtures/ledCanvas.js';
const clean={width:360,height:160,lines:[{text:'932',x:20,y:12,w:80,h:25,confidence:.95}]};
test('all sign candidates receive the remaining time from one deadline',async t=>{
 const frame=ledCanvas(t),budgets=[];
 const result=await runNativePipeline(frame,{isCurrent:()=>true,budgetMs:1000,recognize:async(_data,_current,budget)=>{
   budgets.push(budget);await new Promise(r=>setTimeout(r,12));return {...clean,lines:[]};
 }});
 assert.equal(result.attempted,5);assert.ok(budgets.slice(1).every((b,i)=>b<budgets[i]));
});
test('later OCR time budget exhaustion preserves an earlier reliable sign reading',async t=>{
 const frame=ledCanvas(t);let n=0;
 const result=await runNativePipeline(frame,{isCurrent:()=>true,recognize:async()=>{
   if(++n===1)return clean;
   throw Error('Recognition time budget reached');
 }});
 assert.equal(result.selection.best.route,'932');assert.equal(result.selection.reliable,true);
});
test('station mismatch cannot rewrite 332 to 932 anywhere in the crop pipeline',async t=>{
 const frame=ledCanvas(t);
 const result=await runNativePipeline(frame,{isCurrent:()=>true,context:{routes:['932']},
   recognize:async()=>({...clean,lines:[{...clean.lines[0],text:'332'}]})});
 assert.equal(result.selection.best,undefined);assert.ok(result.selection.rejected.includes('332'));
});
