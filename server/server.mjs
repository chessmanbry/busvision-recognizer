import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const port=Number(process.env.PORT || 8787), host=process.env.HOST || '127.0.0.1';
const token=process.env.BUSVISION_UPLOAD_TOKEN || '';
const loopback=['127.0.0.1','::1','localhost'];
if (!loopback.includes(host) && token.length<32) throw Error('Set BUSVISION_UPLOAD_TOKEN (at least 32 characters) for network access.');
const dataDir=process.env.DATA_DIR || fileURLToPath(new URL('./data',import.meta.url));
const uploads=path.join(dataDir,'uploads'), dataset=path.join(dataDir,'dataset');
for(const dir of [uploads,dataset]) fs.mkdirSync(dir,{recursive:true,mode:0o700});
const app=express();
app.disable('x-powered-by');
const origins=new Set(['https://localhost','capacitor://localhost','http://localhost:5173',
  ...String(process.env.BUSVISION_ORIGINS || '').split(',').filter(Boolean)]);
app.use((req,res,next)=>{
  res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  if ((!token && !loopback.includes(req.hostname)) || (req.headers.origin && !origins.has(req.headers.origin)))
    return res.sendStatus(403);
  next();
});
app.use(cors({origin:[...origins]}));
app.use(morgan(':method :status :response-time ms'));
app.get('/api/health',(_req,res)=>res.json({ok:true,port}));
app.use((req,res,next)=>{
  if (token) {
    const supplied=Buffer.from(req.get('authorization') || ''), expected=Buffer.from('Bearer '+token);
    if(supplied.length!==expected.length || !timingSafeEqual(supplied,expected)) return res.sendStatus(401);
  }
  next();
});
const storage=multer.diskStorage({destination:uploads,filename:(_req,file,done)=>{
  done(null,randomUUID()+path.extname(file.originalname).toLowerCase());
}});
function receive(kind,field,extensions,limit) {
  const upload=multer({storage,limits:{files:1,fields:1,parts:3,fieldSize:65536,fileSize:limit},
    fileFilter:(_req,file,done)=>done(null,extensions.includes(path.extname(file.originalname).toLowerCase()))});
  app.post('/api/upload/'+kind,upload.single(field),(req,res)=>{
    if (!req.file) return res.status(400).json({ok:false,error:'Expected a supported media file'});
    let stored=req.file.path;
    try {
      const meta=JSON.parse(req.body?.meta || '{}');
      if (kind==='annotation') {
        const label=String(meta?.annotation?.label || meta?.videoLabel || 'unlabeled').trim()
          .replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80) || 'unlabeled';
        const folder=path.join(dataset,label);
        fs.mkdirSync(folder,{recursive:true,mode:0o700});
        const dest=path.join(folder,req.file.filename);
        fs.renameSync(stored,dest);stored=dest;
      }
      const file=kind==='video' ? req.file.filename : path.relative(dataDir,stored);
      fs.appendFileSync(path.join(dataDir,'index.jsonl'),JSON.stringify({type:kind,file,meta,receivedAt:new Date().toISOString()})+'\n');
      res.json({ok:true,storedAs:file});
    } catch {
      fs.rmSync(stored,{force:true});
      res.status(400).json({ok:false,error:'Could not save upload'});
    }
  });
}
receive('video','file',['.mp4','.webm','.mov','.m4v'],500*1024*1024);
receive('annotation','image',['.jpg','.jpeg','.png','.webp'],20*1024*1024);
const downloads={index:false,setHeaders:res=>res.setHeader('Content-Disposition','attachment')};
app.use('/uploads',express.static(uploads,downloads));
app.use('/dataset',express.static(dataset,downloads));
app.use((error,_req,res,_next)=>res.status(error instanceof multer.MulterError?413:400).json({ok:false,error:'Request rejected'}));
const server=app.listen(port,host,()=>console.log('BusVision dataset collector listening on '+host+':'+server.address().port));
