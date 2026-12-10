import { Capacitor, registerPlugin } from "@capacitor/core";
const Native = registerPlugin("BusVisionNative");
export const canUseNativeOcr = () =>
  Capacitor.isNativePlatform() &&
  Capacitor.isPluginAvailable("BusVisionNative");
// A manual scan can briefly overlap a cancelled live scan. Drop stale work before it reaches ML Kit.
let previous = Promise.resolve();
export function recognizeNativeText(image, current = () => true, budgetMs = 12000) {
  const deadline = performance.now()+budgetMs;
  const result = previous.then(() => {
    if (!current()) throw Error('Recognition cancelled');
    if (performance.now() >= deadline) throw Error('Recognition time budget reached');
    return Native.recognizeText({image});
  });
  previous = result.catch(() => {});
  return result;
}
