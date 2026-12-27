export type ProductImage = { type: string; bytes: string };

const outputSize = 500;

function canvasFor(image: ImageData): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  return canvas;
}

export async function prepareProductImage(file: File): Promise<ImageData> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
}

function visibleBounds(image: ImageData): [number, number, number, number] {
  let left = image.width;
  let top = image.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (image.data[(y * image.width + x) * 4 + 3] <= 8) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left) throw new Error('No visible product');
  return [left, top, right - left + 1, bottom - top + 1];
}

export function encodeProductImage(image: ImageData, isolated = false): ProductImage {
  const source = canvasFor(image);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = outputSize;
  const context = canvas.getContext('2d')!;
  const [x, y, width, height] = isolated ? visibleBounds(image) : [0, 0, image.width, image.height];
  const scale = (isolated ? 450 : outputSize) / Math.max(width, height);
  const shownWidth = Math.max(1, Math.round(width * scale));
  const shownHeight = Math.max(1, Math.round(height * scale));
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, x, y, width, height,
    Math.round((outputSize - shownWidth) / 2), Math.round((outputSize - shownHeight) / 2), shownWidth, shownHeight);
  const [header, bytes] = canvas.toDataURL('image/webp', 0.88).split(',');
  if (header !== 'data:image/webp;base64' || !bytes) throw new Error('WebP encoding unavailable');
  return { type: 'image/webp', bytes };
}

export async function isolateProduct(image: ImageData): Promise<ImageData> {
  const worker = new Worker(new URL('./product-segmentation.worker', import.meta.url), { type: 'module' });
  try {
    const { mask, size } = await new Promise<{ mask: Float32Array; size: number }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Segmentation timed out')), 45000);
      worker.onmessage = ({ data }) => {
        clearTimeout(timer);
        if (data) resolve(data);
        else reject(new Error('Segmentation unavailable'));
      };
      worker.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Segmentation unavailable'));
      };
      worker.postMessage({ image, assets: new URL('assets/product-vision/', document.baseURI).href });
    });
    let maximum = 0;
    for (const value of mask) maximum = Math.max(maximum, value);
    if (maximum < 0.35) throw new Error('Product could not be identified');

    const matte = new ImageData(size, size);
    for (let pixel = 0; pixel < mask.length; pixel++) {
      const value = Math.max(0, Math.min(1, (mask[pixel] / maximum - 0.28) / 0.58));
      matte.data[pixel * 4 + 3] = Math.round(value * 255);
    }
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(canvasFor(matte), 0, 0, image.width, image.height);
    const alpha = context.getImageData(0, 0, image.width, image.height).data;
    const result = new Uint8ClampedArray(image.data);
    const stride = image.width * 4;
    const trim = Math.max(1, Math.round(Math.max(image.width, image.height) / 500));
    for (let y = 0; y < image.height; y++) {
      const above = Math.max(0, y - trim) * stride;
      const below = Math.min(image.height - 1, y + trim) * stride;
      const row = y * stride;
      for (let x = 0; x < image.width; x++) {
        const column = x * 4 + 3;
        const offset = row + column;
        const edgeAlpha = Math.min(alpha[offset], alpha[above + column], alpha[below + column],
          alpha[row + Math.max(0, x - trim) * 4 + 3], alpha[row + Math.min(image.width - 1, x + trim) * 4 + 3]);
        result[offset] = Math.round(result[offset] * edgeAlpha / 255);
      }
    }
    return new ImageData(result, image.width, image.height);
  } finally {
    worker.terminate();
  }
}

export function enhanceProductImage(image: ImageData): ImageData {
  const { width, height, data } = image;
  const result = new Uint8ClampedArray(data);
  const stride = width * 4;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const offset = y * stride + x * 4;
      if (data[offset + 3] < 240 || data[offset - 1] < 240 || data[offset + 7] < 240 ||
          data[offset - stride + 3] < 240 || data[offset + stride + 3] < 240) continue;
      for (let channel = offset; channel < offset + 3; channel++) {
        const value = data[channel];
        const nearby = (data[channel - 4] + data[channel + 4] + data[channel - stride] + data[channel + stride]) / 4;
        const lift = (255 - value) * value * 0.00018;
        result[channel] = value + lift + Math.max(-14, Math.min(14, (value - nearby) * 0.42));
      }
    }
  }
  return new ImageData(result, width, height);
}
