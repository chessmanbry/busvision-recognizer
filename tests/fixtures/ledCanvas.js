// Native recognition is replaced by a test reader. The real pixel locator runs on the fixture.
export function ledCanvas(t, positions=[[60,16],[220,64]]) {
  const width=360,height=160, pixels=new Uint8ClampedArray(width*height*4);
  for (const [x,y] of positions) for (let k=0;k<3;k++)
    for (let i=0;i<3;i++) for (let j=0;j<15;j++)
      pixels[4*((y+j)*width+x+i+7*k)]=255;
  function canvas() {
    return {width,height,toDataURL:()=> 'localized-crop',getContext:()=>({
      setTransform(){},fillRect(){},drawImage(){},getImageData:()=>({data:pixels.slice()}),putImageData(){},
    })};
  }
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:canvas}});
  t.after(()=>delete globalThis.document);
  return canvas();
}
