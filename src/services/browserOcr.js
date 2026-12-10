import {getOcrDimensions} from './ocrSizing.js';
import {makeCanvas} from './busFrames.js';

export function createBrowserReader() {
  let loading;
  function dispose() {
    const owned = loading;
    loading = null;
    void owned?.then(worker => worker.terminate()).catch(() => {});
  }
  async function recognize(image, current, budget) {
    const model = loading ??= import('tesseract.js').then(({createWorker}) => createWorker('eng'));
    let timer;
    try {
      const read = async () => {
        const worker = await model;
        const im = new Image();
        im.src = image;
        await im.decode();
        if (!current() || loading !== model) throw Error('Recognition cancelled');
        const size = getOcrDimensions(im.width, im.height);
        const input = makeCanvas(size.width,size.height);
        input.getContext('2d').drawImage(im,0,0,input.width,input.height);
        const {data} = await worker.recognize(input, {}, {blocks:true});
        const lines = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines)).map(line => {
          const {x0,y0,x1,y1} = line.bbox;
          return {text:line.text, confidence:line.confidence/100, x:x0,y:y0,w:x1-x0,h:y1-y0};
        });
        return {lines, width:input.width,height:input.height,engine:'tesseract'};
      };
      return await Promise.race([read(), new Promise((_,reject) => {
        timer = setTimeout(() => reject(Error('Recognition time budget reached')), budget);
      })]);
    } catch (e) {
      if (model === loading) dispose();
      throw e;
    } finally { clearTimeout(timer); }
  }
  return {recognize, dispose};
}
