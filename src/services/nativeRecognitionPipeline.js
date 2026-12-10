import { findLedRegions, lampSignal } from "./ledRegions.js";
import { selectNativeRoute } from "./nativeRouteSelection.js";

// The caller supplies only the destination-sign band of a detected bus. Lines stay in band coordinates.
export async function runNativePipeline(
  image,
  { recognize, context, isCurrent, budgetMs = 12000, sideSign = false },
) {
  const started = performance.now(),
    deadline = started + budgetMs;
  let attempted = 0;
  const call = async (data) => {
    if (!isCurrent()) throw new Error("Recognition cancelled");
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error("Recognition time budget reached");
    let timer;
    try {
      attempted++;
      return await Promise.race([
        recognize(data, isCurrent, remaining),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Recognition time budget reached")),
            remaining,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  const encoded = typeof image === 'string';
  const result = await call(encoded ? image : image.toDataURL('image/jpeg', 0.94));
  if (!isCurrent()) throw new Error("Recognition cancelled");
  let selection = selectNativeRoute(
    result.lines,
    result.width,
    result.height,
    context,
  );
  if (selection.reliable) return { ...result, selection, attempted };
  let im = image;
  if (encoded) { im = new Image(); im.src = image; await im.decode(); }
  if (!isCurrent()) throw new Error("Recognition cancelled");
  const scale = Math.min(1, 720 / im.width, 480 / im.height),
    canvas = document.createElement("canvas");
  canvas.width = Math.round(im.width * scale);
  canvas.height = Math.round(im.height * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(im, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const boxes = await locateLights(pixels, canvas.width, canvas.height, sideSign);
  const lines = [...result.lines];
  for (const box of boxes) {
    if (!isCurrent() || performance.now() > deadline - 200) break;
    const crop = document.createElement("canvas");
    crop.width = 600;
    crop.height = Math.max(1, Math.round((600 * box.h) / box.w));
    const cc = crop.getContext("2d", { willReadFrequently: true });
    cc.drawImage(
      im,
      box.x / scale,
      box.y / scale,
      box.w / scale,
      box.h / scale,
      0,
      0,
      crop.width,
      crop.height,
    );
    const pixels = cc.getImageData(0, 0, crop.width, crop.height);
    // Preserve dim red and amber strokes at the edge of a multiplexed display.
    for (let i = 0; i < pixels.data.length; i += 4) {
      const r = pixels.data[i],
        g = pixels.data[i + 1],
        b = pixels.data[i + 2];
      const v = 255 - Math.min(255, lampSignal(r,g,b) * 3);
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v;
    }
    cc.putImageData(pixels, 0, 0);
    let partial;
    try {
      partial = await call(crop.toDataURL("image/png"));
    } catch (error) {
      if (isCurrent() && /time budget/.test(error.message)) break;
      throw error;
    }
    if (!isCurrent()) throw new Error("Recognition cancelled");
    for (const line of partial.lines) {
      lines.push({
        ...line,
        x:
          ((box.x + (line.x / partial.width) * box.w) / canvas.width) *
          result.width,
        y:
          ((box.y + (line.y / partial.height) * box.h) / canvas.height) *
          result.height,
        w: (((line.w / partial.width) * box.w) / canvas.width) * result.width,
        h:
          (((line.h / partial.height) * box.h) / canvas.height) * result.height,
        source: "led-contrast",
      });
    }
    selection = selectNativeRoute(lines, result.width, result.height, context, sideSign);
    // Inspect all shortlisted regions, so competing readable routes remain uncertain.
  }
  return { ...result, lines, selection, attempted };
}

// Keep bright, densely connected lamps from blocking controls or camera rendering.
async function locateLights(pixels, width, height, sideSign) {
  if (typeof Worker === "undefined") return findLedRegions(pixels, width, height, sideSign);
  const worker = new Worker(new URL("./ledRegions.worker.js", import.meta.url), {type:"module"});
  try {
    return await new Promise(resolve => {
      const timer = setTimeout(() => resolve([]), 900);
      const finish = boxes => { clearTimeout(timer); resolve(boxes); };
      worker.onmessage = event => finish(event.data);
      worker.onerror = () => finish([]);
      worker.postMessage({pixels,width,height,sideSign}, [pixels.buffer]);
    });
  } finally { worker.terminate(); }
}
