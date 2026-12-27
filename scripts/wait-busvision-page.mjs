// A fresh WebView can initially have no page, or still be at about:blank.
export async function waitBusVisionPage(port) {
  const until = Date.now()+15000;
  do {
    try {
      const response=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1500)});
      const pages=await response.json();
      const target=pages.find(t=>t.type==='page' && /^https?:\/\/localhost(?:\/|$)/.test(t.url));
      if(target?.webSocketDebuggerUrl)return target.webSocketDebuggerUrl;
    } catch { /* WebView is still starting. */ }
    await new Promise(r=>setTimeout(r,250));
  } while(Date.now()<until);
  throw Error('BusVision debug WebView did not become ready');
}
