import { makeCanvas } from './busFrames.js';
import { Capacitor } from '@capacitor/core';

// Decode the selected image once. The detector, sign crop and optional saved frame share it.
export async function loadPhotoFrame(photo, maxSide = 1600) {
  const src = photo?.webPath || photo?.dataUrl || (photo?.uri && Capacitor.convertFileSrc(photo.uri)) || photo?.path;
  if (!src) throw new Error('沒有可讀取的圖片');
  const image = new Image();
  image.src = src;
  try {
    await image.decode();
  } catch (error) {
    if (!photo.dataUrl || photo.dataUrl === src) throw error;
    image.src = photo.dataUrl;
    await image.decode();
  }
  const longest = Math.max(image.naturalWidth, image.naturalHeight);
  if (!longest) throw new Error('無法解碼圖片');
  if (longest <= maxSide) return image;
  const scale = maxSide / longest;
  const canvas = makeCanvas(image.naturalWidth * scale, image.naturalHeight * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
