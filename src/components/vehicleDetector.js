async function loadBusModel() {
  const tf = await import('@tensorflow/tfjs');
  if (!await tf.setBackend('webgl').catch(() => false)) await tf.setBackend('cpu');
  await tf.ready();
  const coco = await import('@tensorflow-models/coco-ssd');
  return coco.load({base:'lite_mobilenet_v2', modelUrl:'/models/bus/model.json'});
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
  return { load, predict, detect, dispose };
}
