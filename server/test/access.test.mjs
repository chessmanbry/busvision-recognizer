import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';

test('network collector authenticates reads and writes and serves accepted media as a download',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'busvision-test-'));
  const token=randomBytes(32).toString('hex');
  const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('../',import.meta.url),
    env:{...process.env,PORT:'0',HOST:'127.0.0.1',DATA_DIR:dir,BUSVISION_UPLOAD_TOKEN:token},stdio:['ignore','pipe','inherit']});
  const closed=once(child,'close');
  t.after(async()=>{
    if (child.exitCode===null && child.signalCode===null) child.kill();
    try { await closed; } finally { await rm(dir,{recursive:true,force:true}); }
  });
  const output=createInterface({input:child.stdout});
  const {value:line,done}=await output[Symbol.asyncIterator]().next();
  assert.ok(!done,'Collector exited before it announced a listening port');
  const base='http://127.0.0.1:'+line.trim().split(':').at(-1);
  assert.equal((await fetch(base+'/api/health')).status,200);
  assert.equal((await fetch(base+'/api/upload/annotation',{method:'POST'})).status,401);
  assert.equal((await fetch(base+'/dataset/sample.png')).status,401);
  const headers={Authorization:'Bearer '+token},form=new FormData();
  form.set('image',new Blob(['sample'],{type:'image/png'}),'fixture.png');
  form.set('meta',JSON.stringify({annotation:{label:'208'}}));
  const upload=await fetch(base+'/api/upload/annotation',{method:'POST',headers,body:form});
  assert.equal(upload.status,200);
  const path=(await upload.json()).storedAs;
  const file=await fetch(base+'/'+path,{headers});
  assert.equal(file.headers.get('content-disposition'),'attachment');
  assert.equal(await file.text(),'sample');
});
