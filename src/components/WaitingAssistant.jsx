import {followBus} from '../services/autoZoom.js';
import {scanPlan,quietScene} from '../services/scanPlan.js';
import {useEffect,useEffectEvent,useRef,useState} from 'react';
import {Haptics,ImpactStyle} from '@capacitor/haptics';
import {associate,corroborateFragments,observe} from '../services/busEvidence.js';
import {readWaitingTarget,clearWaitingTarget} from '../services/waitingTarget.js';
import {loadBoardingCandidates} from '../services/transitApi.js';
import {readRecognitionContext} from '../services/recognitionContext.js';
import {runNativePipeline} from '../services/nativeRecognitionPipeline.js';
import {canUseNativeOcr} from '../services/nativeOcr.js';
import {fieldEvent,fieldPhoto,fieldClip,fieldStatus} from '../services/fieldSession.js';
import {detectBuses,distantBuses,freezeVideo,makeCanvas,cropFrame,signBand} from '../services/busFrames.js';
import {recordRecognitionTelemetry} from '../services/recognitionTelemetry.js';
import {readGpsStation} from '../services/nearbyStation.js';

export default function WaitingAssistant({videoRef,running,station,commit,detector,recognize,onScene,live,camera,changeZoom,automatic,onOverheat}) {
  const pauseForHeat=useEffectEvent(onOverheat);
  const [alignment,setAlignment]=useState('準備車體偵測');
  const [target,setTarget]=useState(readWaitingTarget);
  const [haptics,setHaptics]=useState(()=>localStorage.getItem('busvision.hapticsOff')!=='true');
  const [eta,setEta]=useState('');
  const inventory=useRef(null);
  const approaching=useRef(false);
  const stationKey=station?.selectedAt;
  useEffect(()=>{
    let active=true,busy=false;
    inventory.current=null;
    async function update(){
      if(busy || !active || document.hidden) return;
      const selected=readRecognitionContext(), waiting=readWaitingTarget();
      if(!waiting && target) setTarget(null);
      if(!selected?.services || selected.selectedAt!==stationKey) {setEta('');approaching.current=false;return;}
      busy=true;
      try {
        const data=await loadBoardingCandidates(selected);
        if(!active || readRecognitionContext()?.selectedAt!==stationKey)return;
        inventory.current={...data,stationKey};
        const live=[...new Set(data.entering.filter(e=>e.until>Date.now()).map(e=>e.name))];
        const due=data.due.filter(r=>!live.includes(r));
        setEta([live.length && '正在進站：'+live.join('、'),due.length && '預估三分鐘內：'+due.join('、')].filter(Boolean).join('。'));
        approaching.current=waiting ? [...live,...due].includes(waiting.routeName) : live.length>0;
      } catch {if(active){inventory.current=null;setEta('到站資料暫不可用');approaching.current=false;}}
      finally{busy=false;}
    }
    void update();
    const timer=setInterval(update,10000);
    return ()=>{active=false;clearInterval(timer);inventory.current=null;approaching.current=false;};
  },[stationKey,target]);

  useEffect(()=>{
    if (!running) return;
    let active=true, tracks=[], timer, lastFrame, lastSample=-Infinity, lastCue=-Infinity, misses=0, lastLock=null;
    let version,changedAt=-Infinity,quiet,blockedUntil=0,nextCenter=0,confirmCenter=false;
    const scene=makeCanvas(32,32).getContext('2d',{willReadFrequently:true});
    const current=()=>active && live() && !document.hidden;
    const input=makeCanvas(1,1);
    async function tick() {
      let frame, delay=approaching.current ? 280 : 500;
      try {
        const v=videoRef.current;
        if (!current() || !v?.videoWidth || v.paused || v.readyState<2) return;
        const cam=camera.current;
        const sample=cam ? await cam.search() : null;
        const valid=()=>current() && (!sample || (cam===camera.current && sample.version===cam.version));
        if (!valid()) return;
        if(version!==sample?.version){
          version=sample?.version;
          tracks=[];lastLock=null;misses=0;quiet=null;nextCenter=0;confirmCenter=false;
        }
        const power={thermal:sample?.thermal,lowPower:sample?.lowPower};
        if (scanPlan(power).pause) { pauseForHeat(); return; }
        const id=sample?.id ?? (v.getVideoPlaybackQuality?.().totalVideoFrames || v.currentTime);
        if (id===lastFrame) return;
        lastFrame=id;
        const at=Date.now(), start=performance.now();
        if(sample && misses>=4 && !approaching.current && power.thermal<3) {
          scene.drawImage(sample.image,0,0,32,32);
          const pixels=scene.getImageData(0,0,32,32).data;
          if(quietScene(quiet,pixels)) {
            quiet=null;
            delay=scanPlan({...power,empty:misses}).delay;
            return;
          }
          quiet=pixels;
        } else quiet=null;
        await detector().load();
        if (!current()) return;
        frame=sample?.image || await freezeVideo(v);
        let boxes=await detectBuses(detector(),frame,input);
        if(!valid())return;
        const recheck=confirmCenter;
        confirmCenter=false;
        if(!boxes.length && sample && cam.ratio<=1 && automatic.current &&
            cam.stops.some(n=>n>cam.ratio+.04) && at-changedAt>=1000 &&
            !power.lowPower && power.thermal<3 && detector().name?.startsWith('yolox-s-') &&
            (recheck || at>=nextCenter)) {
          nextCenter=at+4000;
          boxes=await distantBuses(detector(),frame,input);
          if(!valid())return;
          confirmCenter=!recheck && boxes.length===1;
        }
        const vehicleMs=performance.now()-start;
        const visible=associate(tracks,boxes,at);
        tracks=visible;
        for(const t of visible) t.hits=(t.hits || 0)+1;
        const stable=visible.filter(t=>t.hits>=2 && !t.crowded);
        const lock=visible.length===1 && stable.length===1 ? stable[0] : null;
        if (lock) lastLock={box:lock.box,at,width:frame.width,height:frame.height};
        else if (boxes.length || !lastLock || at-lastLock.at>700 ||
            lastLock.width!==frame.width || lastLock.height!==frame.height) lastLock=null;
        misses=boxes.length ? 0 : misses+1;
        if(cam && automatic.current && at>=blockedUntil) {
          const target=followBus({stops:cam.stops,ratio:cam.ratio,box:lock?.box,
            width:frame.width,height:frame.height,empty:misses,count:boxes.length,
            at,changedAt,thermal:power.thermal});
          if(target!==cam.ratio && (lock || cam.ratio!==cam.min)){
            // Drop all pending reads across a change of field of view.
            onScene(lock?.box,frame,'auto');
            setAlignment(target>cam.ratio?'已找到公車，正在放大':'正在恢復廣角取景');
            const applied=await changeZoom(target,true);
            changedAt=Date.now();
            if(!applied)blockedUntil=changedAt+5000;
            if(applied || !valid()){delay=100;return;}
          }
        }
        onScene(lastLock?.box,frame,lock && Math.floor((lock.misses || 0)/2)%2 ? 'flicker' : 'fast');
        setAlignment(visible.some(t=>t.crowded) ? '公車重疊，等待車體分開' :
          stable.length ? '已找到公車，正在讀取燈牌' : boxes.length ? '正在確認車體' : '尋找公車中');
        const plan=scanPlan({...power,empty:misses,approaching:approaching.current,vehicle:!!boxes.length,
          confirmed:!!lock && at<lock.nextRead});
        delay=plan.delay;
        if (!stable.length && at-lastSample>=4000) {
          recordRecognitionTelemetry({source:'auto-preview-ocr',detector:detector().name,stage:'vehicle',outcome:'searching',attempted:0,vehicleMs,totalMs:performance.now()-start});
          lastSample=at;
        }
        const pending=stable.filter(bus=>!(at<bus.nextRead));
        if (!pending.length) return;
        const overview=frame;
        if (sample) {
          frame=await sample.full();
          if (!valid()) return;
        }
        for (const bus of pending) {
          if (!valid()) break;
          const box=bus.box.map((n,i)=>Math.round(n*(i%2?frame.height/overview.height:frame.width/overview.width)));
          const band=signBand(box), crop=cropFrame(frame,band);
          if (!bus.entered) {
            bus.entered=true;
            fieldEvent('bus_entry',{capturedAt:at,side:band.side});
            if (at-lastCue>=15000 && localStorage.getItem('busvision.hapticsOff')!=='true') {
              lastCue=at; void Haptics.impact({style:ImpactStyle.Light}).catch(()=>{});
            }
            if (fieldStatus().current?.video) cam?.burst();
            fieldClip(v.srcObject);
            if (fieldStatus().current?.photos) fieldPhoto(crop.toDataURL('image/jpeg',.91));
          }
          const selected=readRecognitionContext(), waiting=readWaitingTarget();
          const context=selected || readGpsStation();
          const ocrStart=performance.now();
          const result=await runNativePipeline(crop,{recognize,context,isCurrent:valid,
            maxAttempts:plan.attempts,budgetMs:canUseNativeOcr() ? 2500 : 12000,sideSign:band.side});
          if (!valid()) break;
          setAlignment(result.panels.length ? '已找到公車燈牌，正在確認路線' : '已找到公車，等待燈牌清晰');
          const pick=result.selection, tokens=[...new Set(pick.candidates.map(c=>c.route))];
          const token=pick.reliable && tokens.length===1 ? pick.best.route : '';
          bus.misses=token ? 0 : (bus.misses || 0)+1;
          const data=inventory.current?.stationKey===selected?.selectedAt ? inventory.current : null;
          if (bus.stationKey!==selected?.selectedAt) { bus.fragments=[];bus.history=[];bus.previous=null;bus.stationKey=selected?.selectedAt; }
          const inferred=corroborateFragments(bus,token,data,at,Date.now());
          const fragment=selected?.routes.some(r=>r!==token && r.includes(token));
          const full=token.length>=2 && (!selected || selected.routes.includes(token)) && !(token.length===2 && fragment);
          const weak=waiting && !pick.reliable && tokens.length===1 && pick.best?.route===waiting.routeName &&
            /^\d{3,4}$/.test(tokens[0]) && pick.best.ocrConfidence>=.27 && pick.best.line.y/result.height<.3;
          const outcome=waiting ? observe(bus,weak?tokens[0]:token,waiting.routeName,null,at,weak) : '';
          const route=inferred || (outcome==='visual-match' ? waiting.routeName : '') ||
            (full && bus.previous===token && at-bus.lastRead<3500 ? token : '');
          bus.previous=token;bus.lastRead=at;
          const timings={source:'auto-preview-ocr',detector:detector().name,stage:'sign',outcome:route?'recognized':'unconfirmed',
            vehicleMs,ocrMs:performance.now()-ocrStart,totalMs:performance.now()-start,attempted:result.attempted,panelCount:result.panels.length};
          recordRecognitionTelemetry(timings);
          fieldEvent('ocr',{source:'bus-crop',capturedAt:at,candidates:tokens,ms:Math.round(timings.ocrMs)});
          if (!route) { fieldEvent('no_result',{source:'bus-crop'});continue; }
          bus.nextRead=Date.now()+plan.cooldown;
          const destinations=[...new Set((selected?.services || []).filter(s=>s.name===route && s.destination).map(s=>s.destination))];
          const matched=destinations.filter(d=>result.lines.some(l=>l.confidence>=.6 && l.text.replace(/\s/g,'').includes('往'+d)));
          await commit({route,destination:matched.length===1?matched[0]:'',frame,box,band,crop,result,
            source:'auto-preview-ocr',timings,isCurrent:valid});
        }
      } catch (e) {
        if(current()) {
          tracks=[];onScene(null);
          setAlignment('辨識暫不可用，正在重試');
          fieldEvent('problem',{stage:'bus-scan',message:String(e.message).slice(0,100)});
          delay=1000;
        }
      } finally {
        frame?.close?.();
        if (active) timer=setTimeout(tick,delay);
      }
    }
    void tick();
    return ()=>{active=false;clearTimeout(timer);onScene(null);};
  },[running,videoRef,commit,detector,recognize,onScene,live,camera,changeZoom,automatic]);
  return <section className="bv-waiting" aria-label="候車與對準提示">
    {target && <div className="bv-wait-target"><strong>等 {target.routeName} · {target.destination?'往 '+target.destination:'候車方向待確認'}</strong>
      <button onClick={()=>{clearWaitingTarget();setTarget(null);}}>取消候車目標</button></div>}
    <div>{eta}</div><div>{running?alignment:'車體偵測已暫停'}</div>
    <button aria-pressed={haptics} onClick={()=>{localStorage.setItem('busvision.hapticsOff',String(haptics));setHaptics(!haptics);}}>震動提示{haptics?'開':'關'}</button>
  </section>;
}
