async function loadFallback() {
  const tf = await import('@tensorflow/tfjs');
  if (!await tf.setBackend('webgl').catch(() => false)) await tf.setBackend('cpu');
  await tf.ready();
  const coco = await import('@tensorflow-models/coco-ssd');
  const model=await coco.load({base:'lite_mobilenet_v2', modelUrl:'/models/bus/model.json'});
  return {name:'coco-ssd',detect:(...args)=>model.detect(...args),dispose:()=>model.dispose()};
}

export async function loadBusModel(
  primary=async()=> (await import('../services/yoloClient.js')).loadYolo(),
  backup=loadFallback
) {
  let usingBackup=false;
  let engine;
  async function fallback(error) {
    if(usingBackup)throw error;
    usingBackup=true;
    console.warn('YOLO unavailable, using bundled SSD',String(error?.message));
    engine?.dispose();
    engine=await backup();
  }
  try {engine=await primary();}
  catch(e){await fallback(e);}
  return {
    get name(){return engine.name;},
    async detect(input,limit) {
      try {return await engine.detect(input,limit);}
      catch(e){
        await fallback(e);
        return engine.detect(input,limit);
      }
    },
    dispose(){engine.dispose();}
  };
}

export function createVehicleDetector(loadModel = loadBusModel) {
  let loading;
  let model;
  let prediction;
  let disposed = false;

  function load() {
    if (disposed) return Promise.resolve(null);
    loading ??= Promise.resolve().then(loadModel).then((loadedModel) => {
      if (disposed) {
        loadedModel.dispose();
        return null;
      }
      model = loadedModel;
      return model;
    }).catch((error) => {
      loading = undefined;
      throw error;
    });
    return loading;
  }

  function predict(input, limit) {
    if (disposed || !model || prediction) return null;
    prediction = Promise.resolve().then(() => model.detect(input, limit)).finally(() => {
      prediction = undefined;
      if (disposed) {
        model.dispose();
        model = undefined;
      }
    });
    return prediction;
  }

  function dispose() {
    disposed = true;
    if (model && !prediction) {
      model.dispose();
      model = undefined;
    }
  }

  async function detect(input, limit) {
    while (prediction) await prediction.catch(() => {});
    return predict(input, limit);
  }
  return { load, predict, detect, dispose, get name(){return model?.name;} };
}
