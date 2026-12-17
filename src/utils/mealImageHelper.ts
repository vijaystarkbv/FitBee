import type { GeminiImagePayload } from '../services/geminiService';

export interface CompressedMealPhoto {
  image: GeminiImagePayload;
  previewDataUrl: string;
  width: number;
  height: number;
  approxKb: number;
}

const TARGET_MAX_EDGE = 896;
const MAX_BINARY_BYTES = 920_000; // stays comfortably under 1.4M base64 worker guard

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode selected image.'));
    img.src = src;
  });
}

function drawResizedCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  maxEdge: number
): { canvas: HTMLCanvasElement; width: number; height: number } {
  const safeW = Math.max(1, srcW);
  const safeH = Math.max(1, srcH);
  const scale = Math.min(1, maxEdge / Math.max(safeW, safeH));
  const width = Math.max(1, Math.round(safeW * scale));
  const height = Math.max(1, Math.round(safeH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.');
  }
  ctx.drawImage(source, 0, 0, width, height);
  return { canvas, width, height };
}

function exportCanvasToCompressed(
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CompressedMealPhoto {
  const qualities = [0.78, 0.64, 0.5];
  let bestDataUrl = canvas.toDataURL('image/jpeg', qualities[0]);

  for (const q of qualities) {
    const candidate = canvas.toDataURL('image/jpeg', q);
    bestDataUrl = candidate;
    const base64Part = candidate.split(',')[1] || '';
    const approxBytes = Math.round((base64Part.length * 3) / 4);
    if (approxBytes <= MAX_BINARY_BYTES) {
      return {
        image: {
          mimeType: 'image/jpeg',
          data: base64Part,
        },
        previewDataUrl: candidate,
        width,
        height,
        approxKb: Math.max(1, Math.round(approxBytes / 1024)),
      };
    }
  }

  const fallbackBase64 = bestDataUrl.split(',')[1] || '';
  return {
    image: {
      mimeType: 'image/jpeg',
      data: fallbackBase64,
    },
    previewDataUrl: bestDataUrl,
    width,
    height,
    approxKb: Math.max(1, Math.round((fallbackBase64.length * 3) / 4 / 1024)),
  };
}

/**
 * Compresses & resizes a File/Blob photo via HTML5 Canvas, automatically stripping EXIF GPS/metadata
 * and capping upload payload size well under Cloudflare Worker Free limits.
 */
export async function compressImageFileForMeal(file: Blob): Promise<CompressedMealPhoto> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    try {
      const { canvas, width, height } = drawResizedCanvas(
        bitmap,
        bitmap.width,
        bitmap.height,
        TARGET_MAX_EDGE
      );
      return exportCanvasToCompressed(canvas, width, height);
    } finally {
      bitmap.close();
    }
  }

  const objUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objUrl);
    const { canvas, width, height } = drawResizedCanvas(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      TARGET_MAX_EDGE
    );
    return exportCanvasToCompressed(canvas, width, height);
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

/**
 * Captures the current frame from a live HTMLVideoElement directly into a compressed meal JPEG.
 */
export function captureVideoFrameForMeal(video: HTMLVideoElement): CompressedMealPhoto {
  const srcW = video.videoWidth || 640;
  const srcH = video.videoHeight || 480;
  const { canvas, width, height } = drawResizedCanvas(video, srcW, srcH, TARGET_MAX_EDGE);
  return exportCanvasToCompressed(canvas, width, height);
}
