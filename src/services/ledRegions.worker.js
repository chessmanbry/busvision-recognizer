import {findLedRegions} from './ledRegions.js';

self.onmessage=({data:{id,pixels,width,height,sideSign}})=>{
  self.postMessage({id,panels:findLedRegions(pixels,width,height,sideSign)});
};
