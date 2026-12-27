import {fieldEvent,fieldStatus} from '../services/fieldSession.js';
import {loadStationRecognitionContext} from '../services/transitApi.js';
import {clearWaitingTarget,readWaitingTarget,targetAnnouncement} from '../services/waitingTarget.js';
import {openZoomCamera} from '../services/zoomCamera.js';
import InfoPopup from './InfoPopup.jsx';
import WaitingAssistant from './WaitingAssistant.jsx';
import { ScanLine, Camera as CameraIcon, ImagePlus, Play, Pause, ChevronDown, LocateFixed } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Camera, MediaTypeSelection } from '@capacitor/camera';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { locateNearbyStation } from '../services/stationLocation.js';
import { readGpsStation, setGpsStation } from '../services/nearbyStation.js';
import {loadPhotoFrame} from '../services/photoFrame.js';
import {makeCanvas,freezeVideo,cropFrame,readSingleBus,mapSignLine,frameBus} from '../services/busFrames.js';
import {createBrowserReader} from '../services/browserOcr.js';
import { recordRecognitionTelemetry } from '../services/recognitionTelemetry.js';
import { appendLog } from '../services/recognitionStorage.js';
import {runNativePipeline} from '../services/nativeRecognitionPipeline.js';
import {canUseNativeOcr,recognizeNativeText} from '../services/nativeOcr.js';
import { createVehicleDetector } from './vehicleDetector.js';

import {saveRecognitionContext,readRecognitionContext,clearRecognitionContext} from '../services/recognitionContext.js';

const FOLDER_NAME = 'BusData';
const APP_VOICE_KEY = 'busvision.appVoiceOff';
function nowText() { return new Date().toLocaleString('zh-TW', { hour12: false }); }
function dataUrlToBase64(url) { return url.split(',')[1]; }

async function ensureDir() {
  await Filesystem.mkdir({ path: FOLDER_NAME, directory: Directory.Data, recursive: true }).catch(() => {});
}
async function saveDataUrl(path, dataUrl) {
  if (!path || !dataUrl) return;
  await ensureDir();
  await Filesystem.writeFile({ directory: Directory.Data, path, data: dataUrlToBase64(dataUrl) });
}
async function speak(text, isCurrent) {
  fieldEvent('request',{action:'speech',text});
  try {
    await TextToSpeech.speak({ text, lang: 'zh-TW', rate: 1.02, pitch: 1.0, volume: 1.0 });
    return;
  } catch {
    // Native speech may be unavailable in a browser.
  }
  try {
    if (isCurrent() && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-TW';
      u.rate = 1.02;
      window.speechSynthesis.speak(u);
    }
  } catch {
    // The visual recognition result remains available.
  }
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function withTimeout(promise, ms, label = 'operation') {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timeout ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
async function waitForVideoReady(video, timeoutMs = 2600) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) return true;
    await sleep(90);
  }
  return Boolean(video && video.videoWidth > 0 && video.videoHeight > 0);
}

function debugLog(label, payload = {}) {
  if (/failed|fallback|error|timeout/.test(label)) fieldEvent('problem',{stage:label,message:String(payload.message || '').slice(0,160)});
  if (label==='camera-started') fieldEvent('camera',{width:payload.videoWidth,height:payload.videoHeight});
  if (label==='capture-video') fieldEvent('capture',{width:payload.canvasWidth,height:payload.canvasHeight});
  if (label==='route-candidate') fieldEvent('ocr',{candidates:payload.route?[payload.route]:[]});
  if (import.meta.env.DEV) console.debug('[BusVisionRecognizer]', label);
}

export default function Recorder({ autoStartOnEntry = false }) {
  const videoRef = useRef(null);
  const [status, setStatus] = useState('對準公車車頭後辨識，或拍照、匯入照片。');
  const [zoom,setZoom]=useState(1), [hwMax,setHwMax]=useState(0), [hwMin,setHwMin]=useState(1);
  const nativeCamera=useRef(null);
  const [notice, setNotice] = useState(null);
  const showNotice = React.useCallback(text => setNotice({text}), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), Math.max(8000, Array.from(notice.text).length * 1000));
    return () => clearTimeout(timer);
  }, [notice]);
  const [autoFrame,setAutoFrame]=useState(true);
  const [focus,setFocus]=useState(null);
  const autoFrameRef=useRef(true);
  const exposureMode=useRef('auto');
  const meteredAt=useRef(0);
  const locked=useRef(false);
  const changeZoom=React.useCallback(async (value,automatic=false)=>{
    const cam=nativeCamera.current;
    if(automatic && (!cam || !autoFrameRef.current || !autoRef.current))return false;
    if(!automatic)setZoom(value);
    if(!cam)return false;
    try {
      const applied=await cam.zoom(value);
      if(!applied || cam!==nativeCamera.current)return false;
      setZoom(value);setFocus(null);
      return true;
    } catch {
      if(cam===nativeCamera.current){
        setZoom(cam.ratio);
        setStatus('相機無法切換倍率，繼續使用目前鏡頭');
      }
      return false;
    }
  },[]);
  const chooseZoom=React.useCallback(value=>{
    autoFrameRef.current=false; setAutoFrame(false);setFocus(null);void changeZoom(value);
  },[changeZoom]);

  const [choosing,setChoosing]=useState(false);
  const [alignmentState, setAlignmentState] = useState("idle");
  const streamRef = useRef(null);
  const cameraRequestRef = useRef(0);
  const autoRef = useRef(null);
  const activeRef = useRef(false);
  const liveScanRef = useRef(null);
  const photoActionRef = useRef(false);
  const browserReader = useRef(null);
  const lastSpokenRef = useRef({ route: '', at: 0 });
  const vehicleDetectorRef = useRef(null);


  useEffect(()=>{
    const showError=()=>showNotice(fieldStatus().failure);
    window.addEventListener('field-error',showError);return ()=>window.removeEventListener('field-error',showError);
  },[showNotice]);
  const [announcement, setAnnouncement] = useState('');
  const [engineStatus, setEngineStatus] = useState('號碼牌辨識待命');
  const [running, setRunning] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [stationDisplay, setStationDisplay] = useState(() => readRecognitionContext());
  const [gpsStation, setGpsDisplay] = useState(() => readGpsStation());
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState('');
  const locationBusy = useRef(false);
  const resumeAfterLocation = useRef(false);
  const gpsEnabled = Capacitor.isNativePlatform();
  useEffect(() => {
    const timer = setInterval(() => {
      setStationDisplay(readRecognitionContext());
      setGpsDisplay(readGpsStation());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const [muted, setMuted] = useState(() => localStorage.getItem(APP_VOICE_KEY) === 'true');
  const mutedRef = useRef(muted);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [mirrorMode, setMirrorMode] = useState(false);
  useEffect(()=>{
    const cam=nativeCamera.current, el=videoRef.current;
    if(!cam || !el)return;
    const sync=()=>{
      const r=el.parentElement.getBoundingClientRect();
      const region=focus || {left:0,top:0,width:r.width,height:r.height};
      const left=mirrorMode ? r.width-region.width-region.left : region.left;
      cam.layout({x:r.x+left,y:r.y+region.top,width:region.width,height:region.height,viewport:window.innerWidth,
        extension:Math.max(1,zoom/hwMax),mirror:mirrorMode}).catch(()=>{});
    };
    sync();const observer=new ResizeObserver(sync);observer.observe(el.parentElement);
    return ()=>observer.disconnect();
  },[hwMax,zoom,mirrorMode,focus]);
  useEffect(()=>{
    const el=videoRef.current?.parentElement;
    if(!el)return;
    let start=null;
    const distance=t=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
    const begin=e=>{
      if(e.touches.length===2 && !e.target.closest('button,input,dialog,nav')){
        start={distance:distance(e.touches),zoom:Number(videoRef.current.dataset.zoom)};
        e.preventDefault();
      }
    };
    const move=e=>{
      if(!start || e.touches.length!==2)return;
      e.preventDefault();chooseZoom(Math.max(hwMin,Math.min(15,Math.round(start.zoom*distance(e.touches)/Math.max(1,start.distance)*10)/10)));
    };
    const end=()=>{start=null;};
    el.addEventListener('touchstart',begin,{passive:false});el.addEventListener('touchmove',move,{passive:false});
    el.addEventListener('touchend',end);el.addEventListener('touchcancel',end);
    return ()=>{el.removeEventListener('touchstart',begin);el.removeEventListener('touchmove',move);el.removeEventListener('touchend',end);el.removeEventListener('touchcancel',end);};
  },[chooseZoom,hwMin]);
  const [lastRoute, setLastRoute] = useState('—');
  const [confidence, setConfidence] = useState(0);
  const [rawText, setRawText] = useState('');
  const [lastCrop, setLastCrop] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [busBox, setBusBox] = useState(null);
  const [debugLines, setDebugLines] = useState([]);
  const [debugOpen, setDebugOpen] = useState(false);

  const detector=React.useCallback(()=>vehicleDetectorRef.current ??= createVehicleDetector(),[]);
  const recognize=React.useCallback((image,current,ms)=>canUseNativeOcr()
    ? recognizeNativeText(image,current,ms)
    : (browserReader.current ??= createBrowserReader()).recognize(image,current,ms),[]);
  const live=React.useCallback(()=>!!autoRef.current && activeRef.current && !photoActionRef.current && !liveScanRef.current,[]);
  const onScene=React.useCallback((box,frame,shutter='auto')=>{
    const el=videoRef.current?.parentElement;
    const next=box && el && autoFrameRef.current ? frameBus(box,frame,{width:el.clientWidth,height:el.clientHeight}) : null;
    if (next) next.mirrorLeft=el.clientWidth-next.width-next.left;
    setFocus(next);
    setAlignmentState(box?'bus':autoRef.current?'searching':'idle');
    if (locked.current!==!!next) {
      locked.current=!!next;
      if (next || autoRef.current) setAnnouncement(next?'已鎖定公車，正在讀取燈牌':'繼續尋找公車');
    }
    const now=performance.now();
    if (!box || now-meteredAt.current>4000) meteredAt.current=now;
    const mode=box && now-meteredAt.current>=300 ? shutter : 'auto';
    if (mode!==exposureMode.current) {
      exposureMode.current=mode;
      nativeCamera.current?.exposure(mode).catch(()=>{});
    }
  },[]);
  const reportStatus = (message, announce = true) => {
    setStatus(message);
    if (announce) setAnnouncement(message);
  };

  const locateStation = async () => {
    if (locationBusy.current) return;
    locationBusy.current = true;
    resumeAfterLocation.current = false;
    setLocating(true);
    setLocationNotice('');
    setAnnouncement('');
    try {
      const result = await locateNearbyStation();
      if (!activeRef.current || document.hidden) return;
      const station = result.kind === 'found' ? result.context : null;
      setGpsStation(station);
      setGpsDisplay(station);
      setChoosing(!!station?.choices?.length);
      const messages = {
        denied: '未取得定位權限。你仍可在公車查詢手動設定站點。',
        inaccurate: '定位不夠精準，請在戶外重試或手動設定站點。',
        none: '附近 120 公尺內沒有找到雙北公車站牌。',
      };
      const message = station
        ? `附近站牌：${station.name}，約 ${station.distance} 公尺。${station.ambiguous ? '附近有其他站位，請手動確認方向。' : `本站有 ${station.routes.length} 條行經路線。`}`
        : messages[result.kind];
      setAnnouncement(message);
      if (!station) setLocationNotice(message);
    } catch {
      if (!activeRef.current || document.hidden) return;
      setGpsStation(null);
      setGpsDisplay(null);
      const message = '暫時無法取得位置或站牌。請檢查系統定位及網路後再試。';
      setLocationNotice(message);
      setAnnouncement(message);
    } finally {
      locationBusy.current = false;
      if (activeRef.current) {
        setLocating(false);
        if (resumeAfterLocation.current) startAuto();
      }
      resumeAfterLocation.current = false;
    }
  };

  const pushDebug = (line) => {
    const text = `${new Date().toLocaleTimeString('zh-TW', { hour12: false })} ${line}`;
    setDebugLines((items) => [text, ...items].slice(0, 6));
  };

  const stopCamera = () => {
    setFocus(null);locked.current=false;exposureMode.current='auto';
    const closed=nativeCamera.current?.close();
    nativeCamera.current=null;setHwMax(0);setHwMin(1);setZoom(1);
    setPreviewReady(false);
    cameraRequestRef.current += 1;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    return closed;
  };

  const startCamera = async () => {
    const request = ++cameraRequestRef.current;
    setStatus('正在啟用 App 內相機...');
    try {
      let cam;
      if(Capacitor.isNativePlatform()) {
        try{cam=await openZoomCamera(()=>request===cameraRequestRef.current);}catch(e){debugLog('native-camera-fallback',{message:String(e)});}
      }
      if(request!==cameraRequestRef.current){cam?.close();return;}
      nativeCamera.current=cam;setHwMax(cam?.max || 0);
      const min=Math.ceil((cam?.min ?? 1)*10-.00001)/10;
      setHwMin(min);setZoom(cam?.initial<1 ? min : 1);
      const stream = cam?.stream || await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      if (request !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        const ready = await waitForVideoReady(videoRef.current, 3200);
        if (request !== cameraRequestRef.current) return;
        debugLog('camera-started', { ready, videoWidth: videoRef.current?.videoWidth || 0, videoHeight: videoRef.current?.videoHeight || 0, readyState: videoRef.current?.readyState || 0 });
      }
      setStatus('相機預覽已啟用');
      pushDebug(`WebView 相機 ready=${videoRef.current?.videoWidth || 0}x${videoRef.current?.videoHeight || 0}`);
    } catch (e) {
      if (request !== cameraRequestRef.current) return;
      console.error(e);
      reportStatus('無法開啟相機。請檢查相機權限，或從「辨識操作」選擇匯入圖片。');
    }
  };

  const takePhoto = async () => {
    setStatus('開啟拍照辨識：拍一張公車車頭後會回到 App OCR。');
    const photo = await Camera.takePhoto({quality: 76, targetWidth: 1600, targetHeight: 1600,
      editable: 'no', saveToGallery: false, includeMetadata: false});
    return withTimeout(loadPhotoFrame(photo),12000,'camera image load');
  };

  const selectPhoto = async () => {
    setStatus('請從相簿選擇原始公車照片。選取後會先壓縮成分析用尺寸，避免大圖 DataUrl 造成 WebView 卡死。');
    pushDebug('相簿匯入：等待選圖');
    debugLog('gallery-import-open', { mode: 'uri-resize', maxSide: 1600 });
    const {results} = await Camera.chooseFromGallery({mediaType: MediaTypeSelection.Photo,
      allowMultipleSelection: false, limit: 1, quality: 90, editable: 'no', includeMetadata: false});
    if (!activeRef.current || !results?.length) return null;
    const [photo] = results;
    debugLog('gallery-import-picked', { hasWebPath: Boolean(photo.webPath), hasPath: Boolean(photo.uri) });
    pushDebug('相簿匯入：圖片讀取與縮放中');
    setStatus('已選擇照片，正在讀取並縮小圖片...');
    const frame=await withTimeout(loadPhotoFrame(photo),12000,'gallery image load');
    if (activeRef.current) {
      debugLog('gallery-import-ready',{width:frame.width,height:frame.height});
      pushDebug('相簿匯入：開始 OCR/候選框分析');
    }
    return frame;
  };

  const commit=React.useCallback(async ({route,destination='',frame,box,band,result,source,timings,isCurrent})=>{
    if (!isCurrent()) return;
    const now=Date.now(), key=route+'|'+destination;
    const best=result.selection.best;
    const score=Math.max(.72,best?.score || 0);
    setLastRoute(route);setConfidence(score);setStatus(`已辨識：${route}`);
    const repeated=lastSpokenRef.current.route===key && now-lastSpokenRef.current.at<30000;
    if (repeated && source==='auto-preview-ocr') return;
    // A new manual request still needs an accessible result during speech cooldown.
    if (repeated && mutedRef.current) setAnnouncement(targetAnnouncement(route,destination,readWaitingTarget()));
    const raw=result.lines.map(l=>l.text).join(' ');
    const lines=result.selection.candidates.map(c=>({...mapSignLine(c.line,band,result),label:c.route,score:c.score}));
    const rect=best ? mapSignLine(best.line,band,result) : band;
    const [x,y,w,h]=box, vehicle={x,y,w,h,label:'bus'};
    const detail=cropFrame(frame,rect).toDataURL('image/jpeg',.92);
    setCandidates(lines);setBusBox(vehicle);setLastCrop(detail);setRawText(raw);
    if (!repeated) {
      lastSpokenRef.current={route:key,at:now};
      const target=readWaitingTarget();
      const matched=target?.routeName===route;
      const message=targetAnnouncement(route,destination,target);
      fieldEvent('confirmed',{route,source,direction:destination || '待確認'});
      showNotice(message);
      if (matched && localStorage.getItem('busvision.hapticsOff')!=='true') {
        void Haptics.impact({style:ImpactStyle.Medium}).then(()=>sleep(140)).then(()=>{
          if (isCurrent()) return Haptics.impact({style:ImpactStyle.Medium});
        }).catch(()=>{});
      }
      if (mutedRef.current) {fieldEvent('request',{action:'screen_reader',text:message});setAnnouncement(message);}
      else void speak(message,()=>isCurrent() && !mutedRef.current);
    }
    const id='live_'+now, retain=!fieldStatus().current || fieldStatus().current.photos;
    const imagePath=retain ? FOLDER_NAME+'/'+id+'_frame.jpg' : '';
    const cropPath=retain ? FOLDER_NAME+'/'+id+'_crop.jpg' : '';
    try {
      if (retain) {
        const whole=frame.toDataURL ? frame : cropFrame(frame,{x:0,y:0,w:frame.width,h:frame.height});
        await saveDataUrl(imagePath,whole.toDataURL('image/jpeg',.87));
        await saveDataUrl(cropPath,detail);
      }
      await appendLog({id,createdAtMs:now,createdAt:nowText(),routeNumber:route,correctedRouteNumber:'',
        ocrRawText:raw,confidence:score,source,frameWidth:frame.width,frameHeight:frame.height,
        imageWidth:frame.width,imageHeight:frame.height,busBox:vehicle,searchSource:vehicleDetectorRef.current?.name,
        ocrConfidence:(best?.ocrConfidence || 0)*100,timings,panelBox:rect,allCandidates:lines.slice(0,8),
        imagePath,cropPath,isNight:new Date().getHours()>=18 || new Date().getHours()<=5,isConfirmed:false});
    } catch { if (isCurrent()) setStatus('已辨識 '+route+'，但紀錄儲存失敗'); }
  },[showNotice]);

  const recognizeFrame=async (frame,source,isCurrent)=>{
    const start=performance.now(), timing={source,stage:'vehicle',outcome:'cancelled',attempted:0};
    try {
      setStatus('正在尋找公車車體');setEngineStatus('公車車體定位');
      const context=readRecognitionContext() || (source==='preview-ocr' ? readGpsStation() : null);
      const scan=await readSingleBus(detector(),frame,makeCanvas(1,1),isCurrent,async (crop,side)=>{
        timing.vehicleMs=performance.now()-start;timing.stage='sign';
        return runNativePipeline(crop,{recognize,context,isCurrent,sideSign:side});
      });
      if (!isCurrent() || !scan) return;
      timing.detector=detector().name;
      setBusBox(null);setCandidates([]);setLastCrop('');setRawText('');setLastRoute('—');setConfidence(0);
      if (scan.boxes.length!==1) {
        timing.outcome=scan.boxes.length?'multiple-buses':'no-bus';
        reportStatus(scan.boxes.length?'畫面有多輛公車，請對準其中一輛':'尚未找到公車，請拍到完整車體。');return;
      }
      const {result,band,crop}=scan, {best,reliable,rejected}=result.selection;
      timing.attempted=result.attempted;timing.panelCount=result.panels.length;timing.ocrMs=performance.now()-start-timing.vehicleMs;
      setBusBox(scan.boxes[0]);setCandidates(result.selection.candidates.map(c=>({...mapSignLine(c.line,band,result),label:c.route,score:c.score})));
      if (!best || !reliable || /^\d$/.test(best.route)) {
        timing.outcome=rejected.length && !best?'station-mismatch':'unconfirmed';
        const panel=result.panels[0];
        setLastCrop(panel ? cropFrame(crop,panel).toDataURL('image/jpeg',.9) : '');
        setLastRoute('—');setConfidence(0);setRawText(result.lines.map(l=>l.text).join(' '));
        reportStatus(timing.outcome==='station-mismatch'?'號碼與所選站點不符。':panel?'已找到燈牌，路線號碼尚待確認。':'已找到公車，尚未看清燈牌。');return;
      }
      timing.outcome='recognized';timing.pipelineMs=performance.now()-start;
      await commit({route:best.route,frame,box:scan.boxes[0],band,crop,result,source,timings:timing,isCurrent});
    } catch (e) {
      if (isCurrent()) {timing.outcome='error';reportStatus('辨識暫時無法完成，請再試一次。');}
      debugLog('recognition-failed',{message:e.message});
    } finally {
      timing.totalMs=performance.now()-start;recordRecognitionTelemetry(timing);
      if (isCurrent()) setEngineStatus('燈牌辨識待命');
    }
  };
  const detectOnce=async ()=>{
    if (liveScanRef.current || photoActionRef.current) return;
    const scan={cancelled:false};
    liveScanRef.current=scan;
    const current=()=>activeRef.current && !scan.cancelled && !document.hidden;
    let frame;
    try {
      if (!streamRef.current || !videoRef.current?.videoWidth || videoRef.current.readyState<2) {
        if (streamRef.current) stopCamera();
        await startCamera();
      }
      if (!current() || !streamRef.current) return;
      frame=nativeCamera.current ? await nativeCamera.current.refresh() : await freezeVideo(videoRef.current);
      if (current()) await recognizeFrame(frame,'preview-ocr',current);
    } catch { if(current()) reportStatus('無法取得相機畫面，請重新開啟相機。'); }
    finally { frame?.close?.();if(liveScanRef.current===scan) liveScanRef.current=null; }
  };

  const recognizePhoto = async (readPhoto, source, label) => {
    if (!activeRef.current || photoActionRef.current) return;
    photoActionRef.current = true;
    setAnnouncement('');
    if (liveScanRef.current) liveScanRef.current.cancelled = true;
    const isCurrent = () => activeRef.current && !document.hidden;
    stopAuto();
    const closed=stopCamera();
    try {
      // The system camera needs the rear lens released. The photo picker does not use it.
      if (source==='camera-photo-ocr') await closed;
      if (!isCurrent()) return;
      const frame=await readPhoto();
      if (isCurrent() && frame) await recognizeFrame(frame,source,isCurrent);
    } catch (e) {
      debugLog('photo-acquisition-failed', { source, message: String(e?.message || e) });
      if (isCurrent()) reportStatus(`${label}已取消或無法完成。`);
    } finally {
      photoActionRef.current = false;
    }
  };

  const startAuto = () => {
    if (!activeRef.current || document.hidden || autoRef.current || photoActionRef.current) return;
    const session={};
    autoRef.current=session;
    setRunning(true);
    const ensurePreview=async ()=>{
      if (!streamRef.current) await startCamera();
      if (autoRef.current===session && !streamRef.current) stopAuto({showStatus:false});
    };
    void ensurePreview();
  };
  const stopAuto = ({showStatus=true}={}) => {
    autoRef.current=null; setRunning(false);onScene(null);
    const cam=nativeCamera.current;
    if(cam && autoFrameRef.current)void changeZoom(cam.min);
    if (showStatus) setStatus('已暫停自動辨識');
  };

  const toggleMute = () => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    localStorage.setItem(APP_VOICE_KEY, String(mutedRef.current));
    if (mutedRef.current) {
      void TextToSpeech.stop().catch(() => {});
      window.speechSynthesis?.cancel();
    }
  };

  const toggleMirror = () => {
    setMirrorMode(m=>!m);
  };

  const startOnEntry=React.useEffectEvent(startAuto);
  const pauseAuto=React.useEffectEvent(()=>stopAuto());
  useEffect(() => {
    activeRef.current = true;
    // Release camera resources on backgrounding. Startup policy is set by App.
    const pausePreview = () => {
      if (!activeRef.current) return;
      if (liveScanRef.current) liveScanRef.current.cancelled = true;
      if (autoRef.current) {
        if (locationBusy.current) resumeAfterLocation.current = true;
        pauseAuto();
      }
      stopCamera();
      void TextToSpeech.stop().catch(() => {});
      window.speechSynthesis?.cancel();
    };
    const onVisibility = () => { if (document.hidden) pausePreview(); };
    document.addEventListener('visibilitychange', onVisibility);
    const pauseListener = App.addListener('pause', pausePreview);
    // Defer until the first render settles and discard the timer on unmount.
    const entryTimer = autoStartOnEntry ? setTimeout(startOnEntry, 0) : null;
    return () => {
      activeRef.current = false;
      clearTimeout(entryTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      void pauseListener.then((listener) => listener.remove()).catch(() => {});
      autoRef.current = null;
      browserReader.current?.dispose();
      vehicleDetectorRef.current?.dispose();
      vehicleDetectorRef.current = null;
      stopCamera();
    };
  }, [autoStartOnEntry]);

  return (
    <div data-locked={!!focus} className={`bv-recognizer ${hwMax ? "native-live" : ""}`}>
      <video ref={videoRef} autoPlay playsInline muted aria-hidden="true" tabIndex={-1}
        onPlaying={() => setPreviewReady(true)}
        className={`bv-video ${previewReady ? 'ready' : ''}`}
        data-zoom={zoom} style={focus && !hwMax ? {width:focus.width,height:focus.height,top:focus.top,position:'absolute',objectFit:'fill',opacity:1,
          left:mirrorMode ? focus.mirrorLeft : focus.left,
          transform:mirrorMode?'scaleX(-1)':'none'} : {objectFit:"contain",transform:`scale(${(mirrorMode?-1:1)*(hwMax?1:zoom)}, ${hwMax?1:zoom})`}} />
      <div className={`bv-aim-guide bv-aim-${alignmentState}`} aria-hidden="true" />
      <div className="bv-sr-only" role="status" aria-atomic="true">{announcement}</div>

      <div className="bv-overlay">
        <header className="bv-rec-header">
          <div className="bv-station-location">
            {gpsEnabled ? (
              <button type="button" className="bv-chip bv-location-toggle" aria-disabled={locating}
                aria-label={locating ? '正在尋找附近站牌' : gpsStation ? `附近站牌 ${gpsStation.name}，更新位置` : '定位附近站牌'}
                onClick={locateStation}>
                <LocateFixed size={17} aria-hidden="true" />
                <span>{locating ? '定位中…' : gpsStation?.name || '附近站牌'}</span>
              </button>
            ) : <div className="bv-pill">{engineStatus}</div>}
            {gpsStation && <small>約 {gpsStation.distance} 公尺{gpsStation.ambiguous ? ' · 站位待確認' : ` · ${gpsStation.routes.length} 條路線`}</small>}
          </div>
          <div className="bv-header-actions">
            <button type="button" className="bv-chip" aria-pressed={autoFrame} onClick={()=>{
              autoFrameRef.current=!autoFrame;setAutoFrame(!autoFrame);setFocus(null);
              void changeZoom(autoFrame ? zoom : hwMin);
            }}>自動取景{autoFrame?'開':'關'}</button>
            <button type="button" onClick={toggleMirror} className="bv-chip"
              aria-label="鏡像" aria-pressed={mirrorMode}>鏡像{mirrorMode ? '開' : '關'}</button>
            <button type="button" onClick={toggleMute} className="bv-chip"
              aria-label="App 語音報讀" aria-pressed={!muted} aria-describedby="bv-voice-help">
              報讀{muted ? '關' : '開'}
            </button>
            <span id="bv-voice-help" className="bv-sr-only">
              關閉 App 語音報讀後，辨識結果由螢幕閱讀器播報。
            </span>
          </div>
        </header>

        <div className="bv-rec-dock">
          {choosing && gpsStation?.choices && <section className="bv-station-choices" aria-label="依目的地或下一站確認候車站位">
            <h2>你在哪一側候車？</h2>
            {gpsStation.choices.flatMap(({services})=>services.map(({route,stop,destination,next})=>
              <button className="use-stop" disabled={locating} key={[route.city,route.id,route.pathId,stop.id,stop.order].join('/')} onClick={async()=>{
                setLocating(true);
                try {
                  const selected=await loadStationRecognitionContext(route.city,stop);
                  if(!activeRef.current)return;
                  clearWaitingTarget();saveRecognitionContext(selected);setStationDisplay(readRecognitionContext());
                  setAnnouncement(`已確認${stop.name}，往${destination}的候車站位`);setChoosing(false);
                }catch{setAnnouncement('站點資料暫時無法取得，請再試一次');}
                finally{if(activeRef.current)setLocating(false);}
              }}>{stop.name} · {route.name} 往 {destination || '待確認'}{next && '，下一站'+next}</button>))}
            <button onClick={()=>setChoosing(false)}>略過站位確認</button>
          </section>}
          {notice && <aside className="bv-event"><span>{notice.text}</span><button aria-label="關閉這則提示" onClick={() => setNotice(null)}>×</button></aside>}
          <div className="bv-quick"><label className="bv-zoom-slider"><span>{zoom}×{zoom<1?' 廣角':autoFrame && focus?' 追蹤':''}</span>
            <input type="range" min={hwMin} max="15" step="0.1" value={zoom} disabled={!previewReady}
              aria-label="相機變焦" aria-valuetext={`${zoom} 倍，${zoom<1 ? "廣角" : hwMax && zoom<=hwMax ? "相機變焦" : "數位放大"}`} onChange={e=>chooseZoom(Number(e.target.value))}/></label>
          <InfoPopup><WaitingAssistant key={stationDisplay?.selectedAt} station={stationDisplay} videoRef={videoRef}
            running={running && previewReady} commit={commit} detector={detector} recognize={recognize}
            onScene={onScene} changeZoom={changeZoom} automatic={autoFrameRef} live={live} camera={nativeCamera}
            onOverheat={()=>{
              stopAuto({showStatus:false});void stopCamera();
              const message='手機過熱，已關閉相機。請等降溫後再按開始自動辨識。';
              reportStatus(message);showNotice(message);
            }} />
          {lastRoute !== '—' && confidence > 0 && (
            <div className={`bv-result-card ${confidence >= .72 ? 'high' : 'mid'}`}>
              <span className="label">{confidence >= .72 ? '辨識到' : '待確認'}</span>
              <strong className="route">{lastRoute}</strong>
            </div>
          )}
          {locationNotice && <p className="bv-status-toast">{locationNotice}</p>}
          {status && <p className="bv-status-toast">{status}</p>}
          {stationDisplay && (
            <div className="station-context">
              <span>站點輔助：{stationDisplay.name}<small>{stationDisplay.routes.length} 條行經路線 · 30 分鐘內有效</small></span>
              <button type="button" aria-label="清除辨識站點" onClick={() => {
                clearRecognitionContext();
                setStationDisplay(null);
                setAnnouncement('已清除辨識站點。');
                document.getElementById('bv-actions-toggle')?.focus();
              }}>清除</button>
            </div>
          )}

          </InfoPopup></div>
          <div className="bv-rec-controls" role="group" aria-label="辨識控制">
            <div className="bv-rec-control-head">
              <button type="button" className="bv-auto-toggle" onClick={running ? stopAuto : startAuto}>
                {running ? <Pause size={19} aria-hidden="true" /> : <Play size={19} aria-hidden="true" />}
                {running ? '暫停自動辨識' : '開始自動辨識'}
              </button>
              <button type="button" id="bv-actions-toggle" className="bv-actions-toggle"
                aria-expanded={actionsOpen} aria-controls="bv-rec-actions"
                onClick={() => setActionsOpen((open) => !open)}>
                辨識操作 <ChevronDown size={18} aria-hidden="true" />
              </button>
            </div>
            <div id="bv-rec-actions" className="bv-rec-actions" hidden={!actionsOpen}>
              <div className="bv-rec-action-list">
                <button type="button" onClick={() => detectOnce()}><ScanLine size={19} aria-hidden="true" />立即辨識</button>
                <button type="button" onClick={() => recognizePhoto(takePhoto, 'camera-photo-ocr', '拍照辨識')}><CameraIcon size={19} aria-hidden="true" />拍照辨識</button>
                <button type="button" onClick={() => recognizePhoto(selectPhoto, 'gallery-photo-ocr', '匯入圖片')}><ImagePlus size={19} aria-hidden="true" />匯入圖片</button>
              </div>
              <button type="button" className="bv-debug-toggle" aria-expanded={debugOpen}
                aria-controls="bv-rec-debug" onClick={() => setDebugOpen((open) => !open)}>辨識詳情</button>
              <div id="bv-rec-debug" className="bv-debug-body" hidden={!debugOpen}>
                {confidence > 0 && <div>規則分數 {Math.round(confidence * 100)} / 100</div>}
                {busBox && <div>已定位車輛範圍</div>}
                <div>候選區：{candidates.slice(0, 4).map((c) => `${c.label}${Math.round(c.score * 100)}%`).join(' / ') || '尚未分析'}</div>
                <div>辨識原文：{rawText ? rawText.replace(/\s+/g, ' ').slice(0, 80) : '—'}</div>
                {lastCrop && <img className="bv-crop-preview" src={lastCrop} alt="" />}
                {debugLines.map((line, idx) => <div key={idx} className="debug-line">{line}</div>)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
