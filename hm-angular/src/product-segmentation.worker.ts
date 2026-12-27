import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';

const size = 320;
const mean = [0.485, 0.456, 0.406];
const deviation = [0.229, 0.224, 0.225];

addEventListener('message', async ({ data }: MessageEvent<{ image: ImageData; assets: string }>) => {
  try {
    env.wasm.wasmPaths = data.assets;
    env.wasm.numThreads = 1;
    const session = await InferenceSession.create(data.assets + 'u2netp.onnx', { executionProviders: ['wasm'] });
    const source = new OffscreenCanvas(data.image.width, data.image.height);
    source.getContext('2d')!.putImageData(data.image, 0, 0);
    const resized = new OffscreenCanvas(size, size);
    const context = resized.getContext('2d')!;
    context.drawImage(source, 0, 0, size, size);
    const pixels = context.getImageData(0, 0, size, size).data;
    const plane = size * size;
    const input = new Float32Array(3 * plane);
    for (let channel = 0; channel < 3; channel++) {
      for (let pixel = 0; pixel < plane; pixel++) {
        input[channel * plane + pixel] = (pixels[pixel * 4 + channel] / 255 - mean[channel]) / deviation[channel];
      }
    }
    const output = await session.run({ [session.inputNames[0]]: new Tensor('float32', input, [1, 3, size, size]) },
      [session.outputNames[0]]);
    const mask = output[session.outputNames[0]].data;
    if (!(mask instanceof Float32Array) || mask.length !== plane) throw new Error('Invalid segmentation mask');
    postMessage({ mask, size }, { transfer: [mask.buffer as ArrayBuffer] });
  } catch {
    postMessage(null);
  }
});
