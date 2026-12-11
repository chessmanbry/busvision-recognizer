// Find illuminated lettering on dark display panels inside an already detected bus.
export function lampSignal(r, g, b) {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function lightMasks(data, width, height) {
  const stride = width + 1;
  const integral = new Uint32Array(stride * (height + 1));
  const luma = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      luma[p] = (data[4*p]*3 + data[4*p+1]*6 + data[4*p+2]) / 10;
      sum += Math.max(data[4*p], data[4*p+1], data[4*p+2]);
      integral[(y+1)*stride+x+1] = integral[y*stride+x+1] + sum;
    }
  }
  const color = new Uint8Array(luma.length), bright = new Uint8Array(luma.length), cool = new Uint8Array(luma.length), red = new Uint8Array(luma.length), white = new Uint8Array(luma.length);
  const radius = Math.max(5, Math.min(14, Math.round(width / 55)));
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y-radius)*stride, bottom = Math.min(height, y+radius+1)*stride;
    const rows = (bottom-top)/stride;
    for (let x = 0; x < width; x++) {
      const p = y*width+x, r = data[4*p], g = data[4*p+1], b = data[4*p+2];
      const left = Math.max(0, x-radius), right = Math.min(width, x+radius+1);
      const mean = (integral[bottom+right]-integral[top+right]-integral[bottom+left]+integral[top+left]) / ((right-left)*rows);
      const peak = Math.max(r,g,b), chroma = lampSignal(r,g,b);
      if (peak >= 106 && chroma >= 32 && peak-mean >= 19) {
        color[p]=1;
        if (mean<139 && (g>r+5 || b>r+10)) cool[p]=1;
        if (mean<148 && r>g*1.42 && r>b*1.35) red[p]=1;
        if (chroma>=68 && peak>=148 && peak-mean>=33) bright[p]=1;
      }
      else if (mean < 155 && luma[p] > 144 && chroma < 52 && luma[p]-mean > 49) white[p] = 1;
    }
  }
  return {color, bright, cool, red, white, luma};
}

// Bridge small gaps between LED dots without growing large flat patches of bus paint.
function closeGaps(mask, width, height) {
  const maxStroke = Math.max(20, Math.round(width*.055));
  for (let y=0; y<height; y++) {
    let start=0;
    for (let x=0; x<=width; x++) {
      if (x<width && mask[y*width+x]) continue;
      if (x-start>maxStroke) mask.fill(0,y*width+start,y*width+x);
      start=x+1;
    }
  }
  const closed = mask.slice();
  const across = Math.max(4, Math.min(9, Math.round(width/90)));
  for (let y=0; y<height; y++) {
    let last = -across-2;
    for (let x=0; x<width; x++) if (mask[y*width+x]) {
      if (x-last <= across+1) closed.fill(1, y*width+last+1, y*width+x);
      last = x;
    }
  }
  for (let x=0; x<width; x++) {
    let last = -5;
    for (let y=0; y<height; y++) if (closed[y*width+x]) {
      if (y-last <= 3) for (let row=last+1; row<y; row++) closed[row*width+x] = 1;
      last = y;
    }
  }
  return closed;
}

function components(mask, width, height) {
  const map = closeGaps(mask,width,height), stack = new Int32Array(map.length), parts = [];
  for (let start=0; start<map.length; start++) {
    if (!map[start]) continue;
    let left=width, top=height, right=0, bottom=0, size=0;
    map[start]=0;
    stack[size++]=start;
    while (size) {
      const p=stack[--size], x=p%width, y=Math.floor(p/width);
      left=Math.min(left,x); right=Math.max(right,x);
      top=Math.min(top,y); bottom=Math.max(bottom,y);
      if (x && map[p-1]) {map[p-1]=0; stack[size++]=p-1;}
      if (x+1<width && map[p+1]) {map[p+1]=0; stack[size++]=p+1;}
      if (y && map[p-width]) {map[p-width]=0; stack[size++]=p-width;}
      if (y+1<height && map[p+width]) {map[p+width]=0; stack[size++]=p+width;}
    }
    if (bottom-top >= 3 && bottom-top < height*.74 && right-left >= 1)
      parts.push({left,top,right,bottom});
  }
  return parts;
}

function textRows(parts, glass) {
  const groups = [];
  for (const p of parts.sort((a,b)=>a.left-b.left)) {
    const h = p.bottom-p.top+1, cy=(p.top+p.bottom)/2;
    const row = groups.find(g => {
      const previous=g.last, height=previous.bottom-previous.top+1;
      const gap=p.left-previous.right;
      return gap>=-2 && gap<Math.max(height,h)*(glass ? 2.5 : .85) &&
        Math.max(height,h)<Math.min(height,h)*(glass ? 3.4 : 2.2) &&
        Math.abs(cy-(previous.top+previous.bottom)/2)<Math.max(height,h)*.59;
    });
    if (row) {
      row.last=p; row.top=Math.min(row.top,p.top); row.bottom=Math.max(row.bottom,p.bottom); row.right=p.right;
    } else groups.push({...p,last:p});
  }
  return groups;
}

function measurePanel(part, mask, luma, width, height, kind, data) {
  const {left,top,right,bottom}=part;
  const w=right-left+1, h=bottom-top+1;
  if (w<10 || h<5 || w/h<1.06 || w/h>34) return null;
  let fgSum=0, bgSum=0, bgSq=0, deep=0, strength=0, ink=0, dark=0, runs=0, sx=0, sy=0, sxx=0, sxy=0, columns=0;
  const edges=[];
  for (let x=left; x<=right; x++) {
    let first=height, last=-1;
    for (let y=top; y<=bottom; y++) {
      const p=y*width+x;
      if (luma[p]<170) dark++;
      if (!mask[p]) {
        const v=luma[p];bgSum+=v;bgSq+=v*v;
        if (v<90) deep++;
        continue;
      }
      ink++;fgSum+=luma[p];
      const r=data[4*p], g=data[4*p+1], b=data[4*p+2];
      strength+=kind==='white' ? luma[p] : lampSignal(r,g,b);
      if (x===left || !mask[p-1]) runs++;
      first=Math.min(first,y); last=y;
    }
    if (last<0) continue;
    const dx=x-left, cy=(first+last)/2;
    edges.push([dx,first,last]);
    columns++; sx+=dx; sy+=cy; sxx+=dx*dx; sxy+=dx*cy;
  }
  const occupancy=ink/(w*h), background=dark/(w*h), texture=runs/h;
  if (occupancy<.045 || occupancy>.85 || background<(kind==='white'?.46:.22) || texture<(kind==='white'?3.3:1.65)) return null;
  // Fit a baseline to column centres, then bound the ink in rectified coordinates.
  const denom=columns*sxx-sx*sx;
  const slope=w/h>=2 && denom ? Math.max(-.50,Math.min(.50,(columns*sxy-sx*sy)/denom)) : 0;
  let low=Infinity, high=-Infinity;
  for (const [dx,first,last] of edges) {
    low=Math.min(low,first-slope*dx); high=Math.max(high,last-slope*dx);
  }
  const letterHeight=high-low+1;
  const pad=Math.max(2,Math.ceil(letterHeight*.18));
  const x=Math.max(0,left-pad), y=Math.max(0,top-pad);
  const unlit=Math.max(1,w*h-ink);
  const noise=Math.sqrt(Math.max(0,bgSq/unlit-(bgSum/unlit)**2));
  const backing=(.35+.65*Math.min(1,24/Math.max(8,noise)))*(1+deep/unlit*.65);
  let rim=0, rimSamples=0;
  for (let dx=0; dx<w; dx+=2) for (const r of [low-2,high+2]) {
    const row=Math.round(r+slope*dx);
    if (row<0 || row>=height) continue;
    rim+=luma[row*width+left+dx];
    rimSamples++;
  }
  const matte=rimSamples ? Math.max(.35,1.9-rim/rimSamples/90) : .35;
  // Sunlight can turn a black display grey. Uniform glass and repeated high-contrast strokes still identify it.
  const daylight=Math.min(1.4,Math.max(0,(fgSum/ink-bgSum/unlit)/38))*
    Math.min(1.3,25/Math.max(8,noise))*Math.min(1,texture/8);
  const quality=Math.max(matte*backing*Math.min(1,background/.55),daylight);
  const score=quality*Math.log2(1+ink)*Math.min(1,texture/5)*Math.min(2,strength/ink/94)*(kind==='white'?.48:1);
  return {x,y,w:Math.min(width,right+pad+1)-x,h:Math.min(height,bottom+pad+1)-y,
    top:low+slope*(x-left)-pad,readHeight:letterHeight+2*pad,slope,kind,score};
}

function overlaps(a,b) {
  const w=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x));
  const h=Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const smaller=Math.min(a.w*a.h,b.w*b.h);
  return w*h/smaller>.62 && Math.max(a.w*a.h,b.w*b.h)/smaller<3;
}

export function findLedRegions(data,width,height,sideSign=false) {
  const rows=height;
  const {color,bright,cool,red,white,luma}=lightMasks(data,width,rows), proposals=[];
  for (const [kind,mask] of [['color',cool],['color',red],['color',bright],['color',color],['white',white]]) {
    for (const group of textRows(components(mask,width,rows),mask===cool || mask===red)) {
      const panel=measurePanel(group,mask,luma,width,rows,kind,data);
      if (panel) {
        // View is a ranking hint. An oblique bus can show the front and side displays at once.
        if (!sideSign && panel.y+panel.h/2<height*.52) panel.score*=1.1;
        proposals.push(panel);
      }
    }
  }
  const panels=[];
  for (const panel of proposals.sort((a,b)=>b.score-a.score)) {
    if (!panels.some(p=>overlaps(p,panel))) panels.push(panel);
    if (panels.length===3) break;
  }
  return panels;
}
