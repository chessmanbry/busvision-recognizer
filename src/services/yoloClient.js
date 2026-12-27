import {Capacitor,registerPlugin} from '@capacitor/core';
import {SIZE,decodeBuses} from './yolox.js';

export function loadYolo(){
  const platform=Capacitor.getPlatform();
  if(!['android','ios'].includes(platform))throw Error('Native detector required');
  const native=registerPlugin('BusVisionNative');
  const square=document.createElement('canvas');
  square.width=square.height=SIZE;
  const ctx=square.getContext('2d',{alpha:false});
  return {
    name:platform==='ios'?'yolox-s-coreml':'yolox-s-ncnn',
    async detect(canvas,limit){
      const {width,height}=canvas;
      ctx.fillStyle='#727272';
      ctx.fillRect(0,0,SIZE,SIZE);
      ctx.drawImage(canvas,0,0);
      const image=square.toDataURL('image/jpeg',.94).split(',')[1];
      const {rows}=await native.detectBuses({image});
      return decodeBuses(rows,width,height,limit);
    },
    dispose(){square.width=0;}
  };
}
