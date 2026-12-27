// A camera zoom is centred on the sensor, unlike a movable preview crop.
// Reserve margins on *both* axes for approaching and off-centre buses.
export function zoomStops(min,max,lenses=[]) {
  const stops=[min,1,...lenses.map(n=>Math.round(n*10)/10)];
  return [...new Set(stops.filter(n=>Number.isFinite(n) && n>=min && n<=Math.min(10,max)))].sort((a,b)=>a-b);
}

export function followBus({stops,ratio,box,width,height,empty,count,at,changedAt,thermal}) {
  const wide=stops[0];
  if(count>1 || empty>=2)return wide;
  if(!box || !(width>0 && height>0))return ratio;
  const [x,y,w,h]=box;
  const extent=Math.max(1-2*x/width,2*(x+w)/width-1,1-2*y/height,2*(y+h)/height-1);
  if(!(extent>0) || w<=0 || h<=0)return wide;
  // Hysteresis keeps a moving bus near a changeover point on the same lens.
  if(extent>.91 && ratio>wide)
    return stops.filter(n=>n<ratio && n*extent<=ratio*.8).at(-1) ?? wide;
  if(thermal>=3 || at-changedAt<1200)return ratio;
  const next=stops.find(n=>n>ratio+.04);
  return next && next*extent<=ratio*.78 ? next : ratio;
}

// Skip superseded requests (including pinch gestures) and invalidate old OCR.
export function zoomQueue(apply,initial) {
  let version=0, ratio=initial, tail=Promise.resolve();
  return {
    get version(){return version;},
    get ratio(){return ratio;},
    async ready(){let pending;do {pending=tail;await pending;} while(pending!==tail);return version;},
    set(next) {
      const id=++version;
      const result=tail.then(async()=>{
        if(id!==version)return false;
        if(next!==ratio){await apply(next);ratio=next;}
        return id===version;
      });
      tail=result.catch(()=>{});
      return result;
    }
  };
}
