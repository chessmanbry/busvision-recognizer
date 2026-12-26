// Public image pipeline benchmark in the installed debug App's WebView. Does not alter logs/photos.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
const adbPath = process.env.ADB || `${homedir()}/Library/Android/sdk/platform-tools/adb`;
const serial = process.argv[2];
const checkReader = process.argv.includes('--check-reader');
const outputDir = process.env.BUSVISION_REPORT_DIR || 'test-results/public-buses';
if (!serial) throw new Error('Usage: node scripts/benchmark-public-buses.mjs SERIAL');
const pkg = 'com.chessman.busvision2.recognizer';
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { timeout: 30000, maxBuffer: 12e6 });
const night = process.argv.includes('--night');
const led = night || process.argv.includes('--led');
const rows = JSON.parse(readFileSync('test-assets/public-buses/'+(led?'led-panels.json':'manifest.json'),'utf8'));
// A synthetic number on a blank scene reproduces the detached-plate false announcement.
const side = led && rows.find(r=>r.view==='side' && r.expectedRoute && !r.allowUnconfirmed);
const selected = [...rows.filter(row=>!night || row.expectedRoute && !row.allowUnconfirmed), ...(side?[{file:'masked-side-display',image:side.file,mask:side.display,expectedRoute:null}]:[]),
 {file:'no-bus-number',expectedRoute:null}];
adb('shell','am','start','-W','-n',`${pkg}/com.chessman.busvision2.MainActivity`);
const pid = adb('shell','pidof',pkg).toString().trim().split(' ')[0];
const port = adb('forward','tcp:0',`localabstract:webview_devtools_remote_${pid}`).toString().trim();
let ws; let seq=0; const pending=new Map();
function call(method,params={}) {return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout'));},60000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
// Sample outside the measured interval. Older releases may lack thermalservice.
function conditions() {
 let state='';
 try { state=adb('shell','dumpsys','battery').toString(); } catch { /* Battery data unavailable. */ }
 let thermalStatus=null;
 try {
   const match=adb('shell','dumpsys','thermalservice').toString().match(/Thermal Status:\s*(\d+)/i);
   if(match)thermalStatus=Number(match[1]);
 } catch { /* No thermal data on this device. */ }
 const temperature=state.match(/temperature:\s*(-?\d+)/);
 return {uAh:Number(state.match(/Charge counter:\s*(\d+)/)?.[1]) || null,
   discharging:/status:\s*3\b/.test(state),temperature:temperature ? Number(temperature[1])/10 : null,
   thermalStatus};
}
// Controlled empty scene; camera preview, analysis transport and detector still run on the phone.
async function measureSearch() {
 await evaluate(`(()=>{
   const blank=document.createElement('canvas');blank.width=640;blank.height=480;
   const ctx=blank.getContext('2d');ctx.fillStyle='#555';ctx.fillRect(0,0,640,480);
   const draw=CanvasRenderingContext2D.prototype.drawImage;
   CanvasRenderingContext2D.prototype.drawImage=function(src,...args){
     const cameraJpeg=src instanceof HTMLImageElement && src.src.startsWith('data:image/jpeg;base64,');
     if (cameraJpeg && args.length===2) return draw.call(this,blank,...args,src.width,src.height);
     return draw.call(this,src instanceof HTMLVideoElement?blank:src,...args);
   };
   const bitmap=window.createImageBitmap?.bind(window);
   if(bitmap) window.createImageBitmap=(src,...args)=>bitmap(src instanceof HTMLVideoElement?blank:src,...args);
   const counts=window.__searchCounts={frames:0,bytes:0,ocr:0};
   const original=Capacitor.nativePromise;
   Capacitor.nativePromise=async function(plugin,method,...args){
     if(plugin==='BusVisionNative' && method==='recognizeText')counts.ocr++;
     const value=await original.call(this,plugin,method,...args);
     if(method==='zoomFrame' && value.jpeg){counts.frames++;counts.bytes+=Math.floor(value.jpeg.length*3/4);}
     return value;
   };
   const b=document.querySelector('.bv-auto-toggle');if(b.textContent.includes('開始'))b.click();
 })()`);
 await new Promise(r=>setTimeout(r,10000));
 const sample=()=>evaluate("({...window.__searchCounts,visible:!document.hidden,ready:!!document.querySelector('.bv-video.ready')?.videoWidth,running:document.querySelector('.bv-auto-toggle')?.textContent.includes('暫停')})");
 const first=conditions(), before=await sample(), start=Date.now();
 await new Promise(r=>setTimeout(r,60000));
 const after=await sample(), seconds=(Date.now()-start)/1000, last=conditions();
 if (![before,after].every(x=>x.visible && x.ready && x.running)) throw Error('Keep the app foreground during the search test');
 if (seconds>65 || after.frames<=before.frames) throw Error('Search sample interrupted or camera transport inactive. Repeat with both devices awake.');
 const result={seconds,ocr:after.ocr-before.ocr,frames:after.frames-before.frames,
   jpegBytes:after.bytes-before.bytes,first,last,wholePhoneDischargeMah:first.discharging && last.discharging && last.uAh!==null && first.uAh>last.uAh ? (first.uAh-last.uAh)/1000 : null};
 mkdirSync(outputDir,{recursive:true});writeFileSync(outputDir+'/search.json',JSON.stringify(result,null,2));
 console.log(JSON.stringify(result));
}
// Inject the platform status at the camera bridge. Never change the phone's thermal settings.
async function checkThermalPause() {
 await evaluate(`(()=>{
   const bridge=Capacitor.nativePromise;
   window.__testHeat=false;
   Capacitor.nativePromise=async function(p,m,o) {
     const result=await bridge.apply(this,arguments);
     if(p==='BusVisionNative' && m==='zoomFrame' && o?.search && result?.jpeg){
       window.__testHeat=true;
       return {...result,thermal:4};
     }
     return result;
   };
   const toggle=document.querySelector('.bv-auto-toggle');
   if(toggle?.textContent.includes('開始'))toggle.click();
 })()`);
 for(let n=0;n<150;n++){
   const report=await evaluate(`({
     injected:window.__testHeat,
     stopped:document.querySelector('.bv-auto-toggle')?.textContent.includes('開始'),
     released:document.querySelector('.bv-video')?.srcObject===null && !document.querySelector('.native-live'),
     announced:document.querySelector('[role="status"]')?.textContent.includes('手機過熱'),
     shown:document.querySelector('.bv-event')?.textContent.includes('手機過熱')
   })`);
   if(report.injected && report.stopped && report.released && report.announced && report.shown){
     console.log(JSON.stringify(report));
     mkdirSync(outputDir,{recursive:true});
     writeFileSync(outputDir+'/thermal.json',JSON.stringify(report,null,2));
     return;
   }
   await new Promise(resolve=>setTimeout(resolve,200));
 }
 throw Error('Heat simulation did not pause auto recognition, release the camera and notify the passenger');
}

async function measureWide() {
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 await evaluate("(()=>{const b=document.querySelector('.bv-auto-toggle');if(b?.textContent.includes('開始'))b.click();})()");
 const read=()=>evaluate(`(async()=>{
   const input=document.querySelector('.bv-zoom-slider input');
   const s=await Capacitor.nativePromise('BusVisionNative','zoomFrame',{});
   return {ready:!!input && !input.disabled,min:Number(input?.min),shown:Number(input?.value),
     actual:s.zoomRatio,focalMm:s.focalMm,lens:s.lens,previewFrames:s.displayed};
 })()`);
 let first;
 for(let i=0;i<60;i++){first=await read();if(first.ready && first.focalMm>0)break;await wait(200);}
 if(!first?.ready)throw Error('Camera preview did not open');
 async function settle(ratio) {
   // Camera2 can acknowledge a zoom ratio before the physical lens has switched.
   let stable;
   for(let i=0;i<45;i++){
     const s=await read();
     const atTarget=s.ready && Math.abs(s.actual-ratio)<.035 && Math.abs(s.shown-ratio)<.035 && s.focalMm>0;
     if(!atTarget) {
       stable=undefined;
     } else if(!stable || stable.lens!==s.lens || Math.abs(s.focalMm-stable.focalMm)>.05) {
       stable={...s,since:Date.now()};
     } else if(Date.now()-stable.since>=1000 && s.previewFrames>stable.previewFrames) return s;
     await wait(180);
   }
   throw Error('No live, stable camera preview at requested ratio '+ratio);
 }
 async function set(ratio) {
   await evaluate(`(()=>{const el=document.querySelector('.bv-zoom-slider input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${ratio});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
   return settle(ratio);
 }
 const search=await settle(first.min), main=await set(1), wide=await set(first.min);
 const report={search,main,wide};
 mkdirSync(outputDir,{recursive:true});writeFileSync(outputDir+'/wide.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));
}
const results=[];
const environment={};
try {
 const targets=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
 const target=targets.find(t=>t.type==='page' && /^https?:\/\/localhost(?:\/|$)/.test(t.url));
 if(!target)throw new Error('App target missing');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 ws.onmessage=e=>{const m=JSON.parse(e.data),p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);}};
 for(let i=0;i<60 && !await evaluate("!!document.querySelector('.bv-nav button')");i++) await new Promise(r=>setTimeout(r,150));
 await evaluate(`(()=>{const b=[...document.querySelectorAll('.bv-nav button')].find(b=>b.textContent.trim()==='辨識');b.click();})()`);
 await new Promise(r=>setTimeout(r,500));
 if (checkReader) {
  await evaluate(`(() => {
    const voice = document.querySelector('[aria-label="App 語音報讀"]');
    if (!voice) throw new Error('App voice control missing');
    window.__bvVoicePreference = voice.getAttribute('aria-pressed');
    if (window.__bvVoicePreference === 'true') voice.click();
  })()`);
 }
 await evaluate(`(()=>{window.__bvSavedContext=localStorage.getItem('busvision.station.context.v1');localStorage.removeItem('busvision.station.context.v1');window.__bvOriginalNative=window.Capacitor.nativePromise;window.Capacitor.nativePromise=function(plugin,method,options){if(plugin==='Camera'&&method==='chooseFromGallery')return Promise.resolve({results:[{webPath:window.__bvTestImage}]});if(plugin==='Camera'&&method==='getPhoto')return Promise.resolve({webPath:window.__bvTestImage,format:'jpeg'});if(plugin==='Filesystem'&&method==='writeFile')return Promise.resolve({uri:'test-replay-not-saved'});if(plugin==='TextToSpeech'&&method==='speak')return Promise.resolve();return window.__bvOriginalNative.apply(this,arguments);};})()`);
 if(process.argv.includes('--thermal')) await checkThermalPause();
 else if(process.argv.includes('--wide')) await measureWide();
 else if(process.argv.includes('--search')) await measureSearch();
 else {
   environment.first=conditions();
   await measurePhotos();
   environment.last=conditions();
 }
}finally{
 if(ws?.readyState===1){await evaluate(`(()=>{if(window.__bvOriginalNative){window.Capacitor.nativePromise=window.__bvOriginalNative;delete window.__bvOriginalNative;}delete window.__bvTestImage;if(window.__bvSavedContext)localStorage.setItem('busvision.station.context.v1',window.__bvSavedContext);delete window.__bvSavedContext;if(window.__bvVoicePreference==='true')document.querySelector('[aria-label="App 語音報讀"]')?.click();delete window.__bvVoicePreference;location.reload();})()`).catch(()=>{});}
 ws?.close();for(const p of pending.values())clearTimeout(p.timer);adb('forward','--remove',`tcp:${port}`);
 if(checkReader && !results.some(r=>r.readerAnnouncementVerified))process.exitCode=1;
 if(results.length) {
   mkdirSync(outputDir,{recursive:true});
   const scope=night ? 'Synthetic low light at 32 percent brightness. Includes masked and no-bus controls, not a night field trial.' : led
     ? 'Labeled real front and side displays, including a banded unreadable panel, plus a synthetic no-bus scene. Two rounds using the installed app.'
     : '3 public licensed still images and 1 synthetic no-bus number, 2 sequential rounds, production gallery pipeline; native picker, speech and persistence stubbed; station context disabled; assistant visual labels, no independent double annotation; not a representative accuracy or field latency study';
   writeFileSync(outputDir+'/public-photo-benchmark.json',JSON.stringify({date:new Date().toISOString(),environment,scope,results},null,2));
 }
}

async function measurePhotos() {
 for(let round=0;round<2;round++)for(const sample of selected){
  if (sample.file!=='no-bus-number') {
    const base64=readFileSync(`test-assets/public-buses/${sample.image || sample.file}`).toString('base64');
    await evaluate(`window.__bvTestImage='data:image/jpeg;base64,${base64}'`);
    if(sample.mask) await evaluate(`(async()=>{const im=new Image();im.src=window.__bvTestImage;await im.decode();
      const c=document.createElement('canvas');c.width=im.width;c.height=im.height;
      const ctx=c.getContext('2d');ctx.drawImage(im,0,0);const [x,y,w,h]=${JSON.stringify(sample.mask)};
      ctx.fillStyle='#202020';ctx.fillRect(x*c.width-3,y*c.height-3,w*c.width+6,h*c.height+6);
      window.__bvTestImage=c.toDataURL('image/jpeg',.95);
    })()`);
  } else {
    await evaluate(`(()=>{const c=document.createElement('canvas');c.width=640;c.height=480;
      const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,640,480);x.fillStyle='#000';
      x.font='bold 84px sans-serif';x.fillText('533',165,125);window.__bvTestImage=c.toDataURL('image/jpeg');})()`);
  }
  if (night) await evaluate(`(async()=>{
    // Controlled attenuation only. No device photographs or route-specific pixel edits.
    const im=new Image();im.src=window.__bvTestImage;await im.decode();
    const c=document.createElement('canvas');c.width=im.width;c.height=im.height;
    const ctx=c.getContext('2d');ctx.fillStyle='black';ctx.fillRect(0,0,c.width,c.height);
    ctx.globalAlpha=.32;ctx.drawImage(im,0,0);window.__bvTestImage=c.toDataURL('image/jpeg',.96);
  })()`);
  const before=await evaluate(`JSON.parse(localStorage.getItem('busvision.recognition.timings.v1')||'[]').filter(r=>r.source==='gallery-photo-ocr').at(-1)?.at||''`);
  await evaluate(`(()=>{if(document.visibilityState!=='visible')throw new Error('Keep phone unlocked and BusVision visible');const toggle=document.querySelector('#bv-actions-toggle');if(toggle?.getAttribute('aria-expanded')==='false')toggle.click();})()`);
  await evaluate(`(()=>{window.__bvStarted=Date.now();[...document.querySelectorAll('.bv-rec-action-list button, .four-actions button')].find(b=>b.textContent.includes('匯入圖片')).click();})()`);
  let result;
  for(let j=0;j<800;j++){await new Promise(r=>setTimeout(r,50));result=await evaluate(`(()=>{const rows=JSON.parse(localStorage.getItem('busvision.recognition.timings.v1')||'[]').filter(r=>r.source==='gallery-photo-ocr');return rows.length && rows.at(-1)?.at!==${JSON.stringify(before)}?{wallMs:Date.now()-window.__bvStarted,timing:rows.at(-1),status:document.querySelector('.bv-status-toast')?.textContent,route:document.querySelector('.bv-result-card .route')?.textContent||null}:null;})()`);if(result)break;}
  if(!result)throw new Error('No completed recognition within 40 seconds');
  await new Promise(r=>setTimeout(r,100));
  Object.assign(result,await evaluate(`({status:document.querySelector('.bv-status-toast')?.textContent,route:document.querySelector('.bv-result-card .route')?.textContent||null})`));
  if (checkReader && result.timing.outcome === 'recognized') {
   const { nodes } = await call('Accessibility.getFullAXTree');
   const statusNode = nodes.find(node => !node.ignored && node.role?.value === 'status');
   result.readerAnnouncement = await evaluate("document.querySelector('.bv-sr-only[role=status]')?.textContent");
   result.readerAnnouncementVerified = Boolean(statusNode && result.readerAnnouncement?.includes(result.route));
   if (!result.readerAnnouncementVerified) process.exitCode = 1;
  }
  const announced=result.timing.outcome==='recognized' ? result.route : null;
  results.push({file:sample.file,round:round+1,expected:sample.expectedRoute,announced,exactMatch:announced===sample.expectedRoute,...result});console.log(JSON.stringify(results.at(-1)));
  const missedGate=sample.file==='no-bus-number' && (result.timing.outcome!=='no-bus' || result.timing.attempted!==0);
  const mustRead=(led && !sample.allowUnconfirmed) || ['208','605'].includes(sample.expectedRoute);
  if(process.argv.includes('--assert') && (missedGate || result.timing.outcome==='error' ||
     (announced || mustRead) && announced!==sample.expectedRoute)) process.exitCode=1;
 }
}
