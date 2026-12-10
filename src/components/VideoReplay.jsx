import { useEffect, useRef, useState } from 'react';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { canUseNativeOcr, recognizeNativeText } from '../services/nativeOcr';
import { runNativePipeline } from '../services/nativeRecognitionPipeline';
import {makeCanvas,freezeVideo,readSingleBus} from '../services/busFrames';
import {associate} from '../services/busEvidence';
import { createVehicleDetector } from './vehicleDetector';

const storageKey = 'busvision.lastReplay.v1';
function lastReport() {
  try { return JSON.parse(localStorage.getItem(storageKey)); } catch { return null; }
}
export default function VideoReplay() {
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState('');
  const [expected, setExpected] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [report, setReport] = useState(lastReport);
  const player = useRef(null);
  const generation = useRef(0);
  useEffect(()=>()=>{if (url) URL.revokeObjectURL(url);},[url]);
  function selectFile(event) {
    const next=event.target.files[0] || null;
    setFile(next);setUrl(next?URL.createObjectURL(next):'');
  }
  useEffect(() => () => { generation.current++; }, []);
  function stop() {
    generation.current++;
    player.current?.pause();
    setBusy(false);
    setStatus('測試已停止');
  }
  async function start() {
    if (!canUseNativeOcr()) { setStatus('請在手機 App 執行測試'); return; }
    const video = player.current;
    const id = ++generation.current;
    const current = () => generation.current === id;
    const detector=createVehicleDetector(), input=makeCanvas(1,1);
    let tracks=[];
    setBusy(true);
    setStatus('載入公車偵測模型');
    const events = [];
    const seen = new Set();
    const target = expected.trim().normalize('NFKC').toUpperCase();
    function record(kind, route, frame) {
      const key = kind + route;
      if (seen.has(key)) return false;
      seen.add(key);
      events.push({kind, route, frame, decision:video.currentTime});
      return true;
    }
    try {
      await detector.load();
      if (!current()) return;
      video.currentTime = 0;
      video.playbackRate = 1;
      await video.play();
      if (!current()) return;
      setStatus('正在以一倍速測試');
      let frames = 0;
      let lastTime = -1;
      while (current() && !video.ended) {
        if (video.error) throw new Error('無法解碼影片');
        if (document.hidden || video.paused) throw new Error('播放已中斷，請重新開始');
        if (video.readyState < 2 || video.seeking || video.currentTime === lastTime) {
          await new Promise(resolve => setTimeout(resolve, 35));
          continue;
        }
        const frame = video.currentTime;
        lastTime = frame;
        const image=await freezeVideo(video);
        let scan;
        try {
          scan=await readSingleBus(detector,image,input,current,(crop,sideSign)=>runNativePipeline(crop,{
            recognize:recognizeNativeText, context:null,isCurrent:current,sideSign}));
        } finally {image.close?.();}
        if (!current() || !scan) return;
        frames++;
        if (scan.boxes.length) record('看到車體','',frame);
        tracks=associate(tracks,scan.boxes,frame*1000);
        if (!scan.result) continue;
        const {selection}=scan.result;
        for (const c of selection.candidates) record('OCR 候選',c.route,frame);
        const route=selection.reliable ? selection.best.route : '';
        const stable=route && tracks[0].previous===route;
        tracks[0].previous=route;
        if (stable && !/^\d$/.test(route) && record('確認並要求播報',route,frame)) {
          void TextToSpeech.speak({text:route + ' 路公車',lang:'zh-TW'}).catch(() => {
            if (current()) setStatus('裝置語音播報失敗');
          });
        }
      }
      if (!current()) return;
      const next = {name:file.name, target, frames, events};
      setReport(next);
      localStorage.setItem(storageKey, JSON.stringify(next));
      setStatus('測試完成');
    } catch (e) {
      if (current()) setStatus('測試未完成：' + (e.message || e));
    } finally {
      detector.dispose();
      if (current()) { video.pause(); setBusy(false); }
    }
  }
  return <section><h2>影片回放測試</h2>
    <label>選擇公車影片 <input type="file" accept="video/*" disabled={busy} onChange={selectFile}/></label>
    <label>正確路線（選填） <input value={expected} disabled={busy} onChange={e=>setExpected(e.target.value)}/></label>
    {file && url && <video src={url} ref={player} muted playsInline preload="auto" style={{width:'100%'}}/>}
    <button disabled={!file || !url || busy} onClick={start}>開始影片測試</button>
    {busy && <button onClick={stop}>停止測試</button>}
    <p role="status">{status}</p>
    {report && <><h3>最近完成的影片測試</h3><p>{report.name}，分析 {report.frames} 幀</p>
      {report.target && <p>正確路線 {report.target}：{report.events.find(e=>e.kind==='確認並要求播報' && e.route===report.target)?.decision.toFixed(2) ?? '未確認'}{report.events.some(e=>e.kind==='確認並要求播報' && e.route===report.target) && ' 秒首次報對'}</p>}
      {!report.events.length && <p>未偵測到公車或路線候選</p>}
      <ol>{report.events.map(e=><li key={e.kind+e.route}>{e.kind} {e.route}，畫面 {e.frame.toFixed(2)} 秒，結果 {e.decision.toFixed(2)} 秒{report.target && e.kind==='確認並要求播報' && e.route!==report.target && '（誤報）'}</li>)}</ol></>}
  </section>;
}
