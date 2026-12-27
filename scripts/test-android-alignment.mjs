import {waitBusVisionPage} from './wait-busvision-page.mjs';
// Public image pipeline benchmark in the installed debug App's WebView. Does not alter logs/photos.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
const adbPath = process.env.ADB || `${homedir()}/Library/Android/sdk/platform-tools/adb`;
const serial = process.argv[2];
const optics=process.argv.includes('--optics');
const distant=process.argv.includes('--distant');
const moving = process.argv.includes('--moving');
const outputDir = process.env.BUSVISION_REPORT_DIR || 'test-results/alignment/'+(optics?'optics':moving?'moving':'still');
if (!serial) throw new Error('Usage: node scripts/test-android-alignment.mjs SERIAL [--moving] [--optics] [--distant]');
const pkg = 'com.chessman.busvision2.recognizer';
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { timeout: 30000, maxBuffer: 12e6 });
const rows = JSON.parse(readFileSync('test-assets/public-buses/manifest.json','utf8'));
adb('shell','am','start','-W','-n',`${pkg}/com.chessman.busvision2.MainActivity`);
const pid = adb('shell','pidof',pkg).toString().trim().split(' ')[0];
const port = adb('forward','tcp:0',`localabstract:webview_devtools_remote_${pid}`).toString().trim();
let ws; let seq=0; const pending=new Map();
function call(method,params={}) {return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout'));},60000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}

async function waitFor(expression, timeout, description) {
 const until = Date.now() + timeout;
 do {
  try {
   if (await evaluate(expression)) return true;
  } catch (error) {
   // The test reloads the page to pick up the temporary waiting target.
   if (!/execution context.*destroyed|cannot find context/i.test(error.message)) throw error;
  }
  await new Promise(resolve => setTimeout(resolve, 250));
 } while (Date.now() < until);
 if (description) throw Error('Timed out waiting for ' + description);
 return false;
}

// Read measured camera state; this replay never moves the zoom slider.
async function opticsSample(){
 return evaluate(`(async()=>{
  const s=await Capacitor.nativePromise('BusVisionNative','zoomFrame',{});
  const el=document.querySelector('.bv-zoom-slider input');
  const samples=JSON.parse(localStorage.getItem('busvision.recognition.timings.v1') || '[]');
  const latest=samples.filter(r=>r.source==='auto-preview-ocr' && Date.parse(r.at)>=performance.timeOrigin).at(-1);
  return {actual:s.zoomRatio,mm:s.focalMm,lens:s.lens,frames:s.displayed,min:Number(el.min),shown:Number(el.value),
    locked:document.querySelector('.bv-recognizer')?.dataset.locked==='true',detector:latest?.detector};
 })()`);
}
async function settled(test,description){
 let previous;
 const start=Date.now();
 while(Date.now()-start<24000){
  const s=await opticsSample();
  if(test(s) && Math.abs(s.shown-s.actual)<.05 && s.mm>0){
   if(!previous || previous.s.lens!==s.lens || previous.s.mm!==s.mm || previous.s.shown!==s.shown)
    previous={s,at:Date.now()};
   else if(Date.now()-previous.at>=1000 && s.frames>previous.s.frames)return s;
  } else previous=null;
  await new Promise(r=>setTimeout(r,230));
 }
 throw Error('No settled '+description+' '+JSON.stringify(await opticsSample()));
}
const results=[];
let preferences;
try {
 ws=new WebSocket(await waitBusVisionPage(port));
 await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);}});
 const ready = "typeof window.Capacitor?.nativePromise === 'function' && !!document.querySelector('.bv-auto-toggle')";
 await waitFor(ready, 30000, 'the native bridge and recognition page');
 const previousPage = await evaluate('performance.timeOrigin');
 preferences=await evaluate("Object.fromEntries(['busvision.waitingTarget.v1','busvision.hapticsOff','busvision.appVoiceOff'].map(key=>[key,localStorage.getItem(key)]))");
 await evaluate("localStorage.setItem('busvision.hapticsOff','false');localStorage.setItem('busvision.appVoiceOff','false');");
 await evaluate(`localStorage.setItem('busvision.waitingTarget.v1',JSON.stringify({city:'taipei',routeId:'test-unmatched-feed',routeName:'208',destination:'測試方向',stop:{id:'test-stop',name:'測試站',direction:'0'},createdAt:Date.now()}));location.reload();`);
 await waitFor(`performance.timeOrigin !== ${previousPage} && ${ready}`, 30000, 'the reloaded recognition page');
 await evaluate(`(()=>{window.__draw=CanvasRenderingContext2D.prototype.drawImage;window.__native=Capacitor.nativePromise;window.__cues=[];Capacitor.nativePromise=function(p,m,o){if(p==='BusVisionNative'&&m==='recognizeText'){return window.__native.apply(this,arguments).then(r=>{if(window.__image && window.__inspect){window.__inspect.push({width:r.width,height:r.height,lines:r.lines?.map(l=>[l.text,Math.round(l.confidence*100),Math.round(l.y/r.height*100)])});if(window.__inspect.length>10)window.__inspect.shift();}return r;});}if(p==='TextToSpeech'&&m==='speak'){window.__cues.push({p,text:o.text,at:Date.now()});return Promise.resolve();}if(p==='Haptics'){window.__cues.push({p,at:Date.now()});return Promise.resolve();}if(p==='Filesystem'&&m==='writeFile')return Promise.resolve({uri:'replay-not-saved'});return window.__native.apply(this,arguments);};CanvasRenderingContext2D.prototype.drawImage=function(input,...args){const fromCamera=input instanceof HTMLVideoElement || (input instanceof HTMLImageElement && input.src.startsWith('data:image/jpeg;base64,') && args.length===2 && this.canvas!==window.__scene);
 if (!fromCamera || !window.__image) return window.__draw.call(this,input,...args);
 const c=window.__scene ||= document.createElement('canvas');
 const w=input.videoWidth || input.width,h=input.videoHeight || input.height;
 if(c.width!==w || c.height!==h){c.width=w;c.height=h;}
 const ctx=c.getContext('2d'), im=window.__image;
 const nativeFrame=!(input instanceof HTMLVideoElement);
 const transform=this.getTransform(), angle=nativeFrame?Math.atan2(transform.b,transform.a):0;
 const sideways=Math.abs(Math.sin(angle))>.5;
 const frameWidth=sideways?h:w,frameHeight=sideways?w:h;
 const slider=document.querySelector('.bv-zoom-slider input');
 // Recreate the corresponding field of view in the test image only.
 const factor=${optics} ? Math.min(1.06,${distant ? .15 : .41}*Number(slider.value)/Number(slider.min)) : .9;
 const fit=Math.min(frameWidth/im.width,frameHeight/im.height)*factor;
 const dx=${moving} ? Math.sin(performance.now()/1500)*frameWidth*.04:0;
 ctx.fillStyle='#242831';ctx.fillRect(0,0,w,h);
 // Undo the actual sensor rotation so the injected scene is upright after capture.
 ctx.save();ctx.translate(w/2,h/2);ctx.rotate(-angle);ctx.translate(dx,0);
 window.__draw.call(ctx,im,-im.width*fit/2,-im.height*fit/2,im.width*fit,im.height*fit);
 ctx.restore();return window.__draw.call(this,c,...args);
};})()`);
 await waitFor("!!document.querySelector('.bv-video.ready')?.videoWidth && document.querySelector('.bv-auto-toggle')?.textContent.includes('暫停')", 30000, 'the camera and automatic recognition');
 // A playing preview can precede the first inference by several seconds on a cold start.
 await waitFor(`JSON.parse(localStorage.getItem('busvision.recognition.timings.v1') || '[]')
  .some(row => row.source === 'auto-preview-ocr' && Date.parse(row.at) >= performance.timeOrigin)`, 60000, 'the first inference');
 if(optics)results.push({file:'wide',...await settled(s=>!s.locked && Math.abs(s.min-s.actual)<.05,'wide search')});
 for(const sample of rows.filter(s=>!optics || s.expectedRoute==='208')){
  const data=readFileSync('test-assets/public-buses/'+sample.file).toString('base64');
  await evaluate(`(async()=>{const im=new Image();im.src='data:image/jpeg;base64,${data}';await im.decode();window.__inspect=[];window.__cues=[];window.__image=im;const b=document.querySelector('.bv-auto-toggle');if(b?.textContent.includes('開始'))b.click();})()`);
  if(optics){
   const focus=await settled(s=>s.locked && s.actual>=(distant ? 2.5 : .98) && s.actual>s.min+.1,'automatic zoom');
   results.push({file:'focus',...focus});
   console.log('focus',focus);
  } else await new Promise(r=>setTimeout(r,9000));
  // Keep the target visible while a slower device finishes its second independent read.
  if (sample.expectedRoute === '208' && !optics) {
   const alerted = await waitFor("window.__cues.some(c=>c.text?.includes('208，方向待確認')) && window.__cues.filter(c=>c.p==='Haptics').length>=2", 25000);
   if (!alerted) {
    console.error('Missing 208 announcement or haptic cues');
    process.exitCode = 1;
   }
  }
  results.push({file:sample.file,...await evaluate(`({alignment:document.querySelector('.bv-waiting')?.textContent,guide:document.querySelector('.bv-aim-guide')?.className,locked:document.querySelector('.bv-recognizer')?.dataset.locked==='true',inspect:window.__inspect,cues:window.__cues,cropDiagnostics:JSON.parse(localStorage.getItem('busvision.recognition.timings.v1')||'[]').filter(r=>r.source==='auto-preview-ocr').slice(-6).map(r=>[r.outcome,r.ocrMs]),route:document.querySelector('.bv-result-card .route')?.textContent})`)});
  console.log(JSON.stringify(results.at(-1)));
  mkdirSync(outputDir,{recursive:true});const shot=await call('Page.captureScreenshot',{format:'png'});writeFileSync(`${outputDir}/alignment-${sample.file}.png`,Buffer.from(shot.data,'base64'));
 }
 await evaluate(`(()=>{const c=document.createElement('canvas');c.width=640;c.height=480;window.__image=c;window.__cues=[];const b=document.querySelector('.bv-auto-toggle');if(b?.textContent.includes('開始'))b.click();})()`);
 await new Promise(r=>setTimeout(r,9000));
 results.push({file:'blank',...await evaluate(`({alignment:document.querySelector('.bv-waiting')?.textContent,guide:document.querySelector('.bv-aim-guide')?.className,cues:window.__cues})`)});
 console.log(JSON.stringify(results.at(-1)));
 if(optics){
   const end=await settled(s=>!s.locked && Math.abs(s.min-s.actual)<.05,'return to wide');
   results.push({file:'return',...end});
   const [wide,focus]=results;
   const switched=!!wide.lens && !!focus.lens && wide.lens!==focus.lens && focus.mm>wide.mm+.1 &&
     end.lens===wide.lens && Math.abs(end.mm-wide.mm)<.1;
   console.log('optical handoff',switched,'return',end);
   if(!switched || focus.detector!=='yolox-s-ncnn')process.exitCode=1;
 }
 const target=results.find(r=>r.file===rows.find(sample=>sample.expectedRoute==='208').file);
 if (!target?.locked || !target.guide?.includes('bv-aim-bus')) process.exitCode=1;
 const blank = results.find(r=>r.file==='blank');
 if (!blank.guide?.includes('bv-aim-searching') || blank.cues.some(c => c.p === 'Haptics' || c.text?.includes('208'))) process.exitCode=1;
}finally{
 if(ws?.readyState===1 && preferences)await evaluate(`(()=>{for(const [key,value] of Object.entries(${JSON.stringify(preferences)})){if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}location.reload();})()`).catch(()=>{});
 ws?.close();for(const p of pending.values())clearTimeout(p.timer);adb('forward','--remove',`tcp:${port}`);
 mkdirSync(outputDir,{recursive:true});writeFileSync(outputDir+'/alignment-replay.json',JSON.stringify({moving,optics,distant,scope:'Real bundled detector in phone WebView; video canvas fed licensed still photos. Speech and haptics recorded, not physical field test.',results},null,2));
}
