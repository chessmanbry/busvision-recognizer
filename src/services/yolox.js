// Sparse rows come from the same 320px YOLOX-S graph on both platforms.
// Each row contains the anchor index, four raw offsets, and objectness × P(bus).
export const SIZE=320;

function duplicate([x,y,w,h],[a,b,c,d]) {
  const intersection=Math.max(0,Math.min(x+w,a+c)-Math.max(x,a))*
    Math.max(0,Math.min(y+h,b+d)-Math.max(y,b));
  return intersection>.45*(w*h+c*d-intersection);
}

export function decodeBuses(rows,width,height,limit=8) {
  if(!Array.isArray(rows) || rows.length%6 || rows.length>2100*6)throw Error('Invalid YOLO output');
  const hits=[];
  for(let p=0;p<rows.length;p+=6) {
    const id=rows[p], score=rows[p+5];
    if(!Number.isInteger(id) || id<0 || id>=2100 || !Number.isFinite(score) || score<.55 || score>1)continue;
    const [start,stride]=id<1600?[0,8]:id<2000?[1600,16]:[2000,32];
    const side=SIZE/stride, cell=id-start;
    const cx=(cell%side+rows[p+1])*stride,cy=(Math.floor(cell/side)+rows[p+2])*stride;
    const w=Math.exp(rows[p+3])*stride,h=Math.exp(rows[p+4])*stride;
    if(!Number.isFinite(w+h) || w>width*2 || h>height*2)continue;
    const left=Math.max(0,cx-w/2),top=Math.max(0,cy-h/2);
    const right=Math.min(width,cx+w/2),bottom=Math.min(height,cy+h/2);
    if(right-left>=5 && bottom-top>=5)
      hits.push({class:'bus',score,bbox:[left,top,right-left,bottom-top]});
  }
  const kept=[];
  for(const hit of hits.sort((a,b)=>b.score-a.score)) {
    if(!kept.some(k=>duplicate(k.bbox,hit.bbox)))kept.push(hit);
    if(kept.length>=limit)break;
  }
  return kept;
}
