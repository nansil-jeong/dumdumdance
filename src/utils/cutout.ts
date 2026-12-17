export type CutoutMode = 'paper' | 'photo';

export interface CutoutResult {
  canvas: HTMLCanvasElement;
  dataUrl: string;
  width: number;
  height: number;
  foregroundRatio: number;
}

const MAX_PROCESS_SIZE = 640;

/**
 * Draw source into a normalized offscreen canvas capped at MAX_PROCESS_SIZE.
 */
function prepareSourceCanvas(
  source: HTMLCanvasElement | HTMLImageElement,
  srcW: number,
  srcH: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; width: number; height: number } {
  const scale = Math.min(1, MAX_PROCESS_SIZE / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, width, height);
  return { canvas, ctx, width, height };
}

/**
 * Estimate smooth local paper illumination field using bright-percentile block downsampling
 * + Gaussian smoothing + bilinear upsampling. Handles uneven lighting & shadows on paper.
 */
function estimatePaperIllumination(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { bgR: Float32Array; bgG: Float32Array; bgB: Float32Array } {
  const gridW = Math.max(8, Math.min(36, Math.round(width / 16)));
  const gridH = Math.max(8, Math.min(36, Math.round(height / 16)));
  const cellCount = gridW * gridH;

  let gridR = new Float32Array(cellCount);
  let gridG = new Float32Array(cellCount);
  let gridB = new Float32Array(cellCount);
  const gridWeight = new Float32Array(cellCount);

  // Also estimate global bright-neutral paper color as fallback for dark/filled patches
  let globalR = 0;
  let globalG = 0;
  let globalB = 0;
  let globalCount = 0;

  // Sample grid cells: collect top-brightest low-saturation pixels per cell
  for (let gy = 0; gy < gridH; gy++) {
    const y0 = Math.floor((gy * height) / gridH);
    const y1 = Math.floor(((gy + 1) * height) / gridH);
    for (let gx = 0; gx < gridW; gx++) {
      const x0 = Math.floor((gx * width) / gridW);
      const x1 = Math.floor(((gx + 1) * width) / gridW);

      let bestLum = -1;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let cnt = 0;

      // Pass 1: find maximum luminance (penalizing high chroma) in cell
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * width + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const lum = r * 0.299 + g * 0.587 + b * 0.114;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const score = lum - chroma * 0.6;
          if (score > bestLum) bestLum = score;
        }
      }

      // Pass 2: average pixels near cell's brightest paper tone
      const minScore = bestLum - 18;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * width + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const lum = r * 0.299 + g * 0.587 + b * 0.114;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const score = lum - chroma * 0.6;
          if (score >= minScore) {
            sumR += r;
            sumG += g;
            sumB += b;
            cnt++;
          }
        }
      }

      const idx = gy * gridW + gx;
      if (cnt > 0) {
        const mr = sumR / cnt;
        const mg = sumG / cnt;
        const mb = sumB / cnt;
        gridR[idx] = mr;
        gridG[idx] = mg;
        gridB[idx] = mb;
        const mLum = mr * 0.299 + mg * 0.587 + mb * 0.114;
        const mChroma = Math.max(mr, mg, mb) - Math.min(mr, mg, mb);
        // Trust bright neutral patches much more than dark/colored patches
        gridWeight[idx] = mLum > 95 && mChroma < 55 ? 1 : 0.08;
        if (mLum > 125 && mChroma < 45) {
          globalR += mr;
          globalG += mg;
          globalB += mb;
          globalCount++;
        }
      }
    }
  }

  const fallbackR = globalCount > 0 ? globalR / globalCount : 230;
  const fallbackG = globalCount > 0 ? globalG / globalCount : 230;
  const fallbackB = globalCount > 0 ? globalB / globalCount : 230;

  // Replace low-confidence patches (e.g. inside large dark filled shapes) with fallback paper color
  for (let i = 0; i < cellCount; i++) {
    if (gridWeight[i] < 0.5) {
      gridR[i] = gridR[i] * 0.15 + fallbackR * 0.85;
      gridG[i] = gridG[i] * 0.15 + fallbackG * 0.85;
      gridB[i] = gridB[i] * 0.15 + fallbackB * 0.85;
    }
  }

  // Smooth the illumination grid (3 passes of 3x3 box blur)
  for (let pass = 0; pass < 3; pass++) {
    const nextR = new Float32Array(cellCount);
    const nextG = new Float32Array(cellCount);
    const nextB = new Float32Array(cellCount);
    for (let gy = 0; gy < gridH; gy++) {
      for (let gx = 0; gx < gridW; gx++) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = gy + dy;
          if (ny < 0 || ny >= gridH) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= gridW) continue;
            const nIdx = ny * gridW + nx;
            sr += gridR[nIdx];
            sg += gridG[nIdx];
            sb += gridB[nIdx];
            c++;
          }
        }
        const idx = gy * gridW + gx;
        nextR[idx] = sr / c;
        nextG[idx] = sg / c;
        nextB[idx] = sb / c;
      }
    }
    gridR = nextR;
    gridG = nextG;
    gridB = nextB;
  }

  // Bilinearly upscale to full image size
  const total = width * height;
  const bgR = new Float32Array(total);
  const bgG = new Float32Array(total);
  const bgB = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    const fy = ((y + 0.5) * gridH) / height - 0.5;
    const y0 = Math.max(0, Math.min(gridH - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(gridH - 1, y0 + 1));
    const ty = Math.max(0, Math.min(1, fy - y0));

    for (let x = 0; x < width; x++) {
      const fx = ((x + 0.5) * gridW) / width - 0.5;
      const x0 = Math.max(0, Math.min(gridW - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(gridW - 1, x0 + 1));
      const tx = Math.max(0, Math.min(1, fx - x0));

      const i00 = y0 * gridW + x0;
      const i10 = y0 * gridW + x1;
      const i01 = y1 * gridW + x0;
      const i11 = y1 * gridW + x1;

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const pIdx = y * width + x;
      bgR[pIdx] = gridR[i00] * w00 + gridR[i10] * w10 + gridR[i01] * w01 + gridR[i11] * w11;
      bgG[pIdx] = gridG[i00] * w00 + gridG[i10] * w10 + gridG[i01] * w01 + gridG[i11] * w11;
      bgB[pIdx] = gridB[i00] * w00 + gridB[i10] * w10 + gridB[i01] * w01 + gridB[i11] * w11;
    }
  }

  return { bgR, bgG, bgB };
}

/**
 * Perceptual color distance (redmean approximation).
 */
function colorDistance(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(
    (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db
  );
}

/**
 * Remove isolated 1-2px noise dots and soften harsh 1px cutout boundaries.
 */
function cleanAndFeatherAlpha(alpha: Uint8ClampedArray, width: number, height: number): void {
  // Pass 1: despeckle isolated opaque noise pixels
  const cleaned = new Uint8ClampedArray(alpha);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (alpha[idx] < 24) {
        cleaned[idx] = 0;
        continue;
      }
      let solidNeighbors = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (alpha[(y + dy) * width + (x + dx)] > 64) {
            solidNeighbors++;
          }
        }
      }
      if (solidNeighbors <= 1) {
        cleaned[idx] = 0;
      }
    }
  }

  // Pass 2: gently feather edge pixels adjacent to transparency
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const a = cleaned[idx];
      if (a === 0) {
        alpha[idx] = 0;
        continue;
      }
      const touchesTransparent =
        cleaned[idx - 1] === 0 ||
        cleaned[idx + 1] === 0 ||
        cleaned[idx - width] === 0 ||
        cleaned[idx + width] === 0;
      if (touchesTransparent) {
        const avg =
          (a * 4 +
            cleaned[idx - 1] +
            cleaned[idx + 1] +
            cleaned[idx - width] +
            cleaned[idx + width]) /
          8;
        alpha[idx] = Math.round(avg);
      } else {
        alpha[idx] = a;
      }
    }
  }
}

/**
 * Paper drawing cutout: flattens paper lighting/shadows and isolates ink/crayon strokes
 * with crisp alpha transparency.
 */
function runPaperCutout(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number // 0..100 (higher = more aggressive background removal)
): Uint8ClampedArray {
  const { bgR, bgG, bgB } = estimatePaperIllumination(data, width, height);
  const total = width * height;
  const alpha = new Uint8ClampedArray(total);

  // strength 0..100 -> cutoff 16..88 (default 50 -> 52)
  const cutoff = 16 + (strength / 100) * 72;
  const softBand = 16;

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];

    const pr = Math.max(45, bgR[i]);
    const pg = Math.max(45, bgG[i]);
    const pb = Math.max(45, bgB[i]);

    // Normalize relative to local paper color
    const nr = Math.min(255, (r / pr) * 255);
    const ng = Math.min(255, (g / pg) * 255);
    const nb = Math.min(255, (b / pb) * 255);

    const lum = nr * 0.299 + ng * 0.587 + nb * 0.114;
    const lumDrop = 255 - lum;
    const chroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);

    // Keep dark lines AND bright colorful marker/crayon strokes
    const fgScore = Math.max(lumDrop, chroma * 0.9);

    if (fgScore <= cutoff - softBand * 0.5) {
      alpha[i] = 0;
    } else if (fgScore >= cutoff + softBand * 0.5) {
      alpha[i] = 255;
      // Gently boost ink contrast against normalized white so strokes look vivid
      data[p] = Math.max(0, Math.min(255, Math.round(nr * 0.94)));
      data[p + 1] = Math.max(0, Math.min(255, Math.round(ng * 0.94)));
      data[p + 2] = Math.max(0, Math.min(255, Math.round(nb * 0.94)));
    } else {
      const t = (fgScore - (cutoff - softBand * 0.5)) / softBand;
      alpha[i] = Math.round(Math.max(0, Math.min(1, t)) * 255);
      data[p] = Math.max(0, Math.min(255, Math.round(nr * 0.94)));
      data[p + 1] = Math.max(0, Math.min(255, Math.round(ng * 0.94)));
      data[p + 2] = Math.max(0, Math.min(255, Math.round(nb * 0.94)));
    }
  }

  cleanAndFeatherAlpha(alpha, width, height);
  return alpha;
}

/**
 * General photo cutout: samples dominant border background colors and removes connected
 * background regions via edge BFS flood-fill with gradient awareness.
 */
function runPhotoCutout(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number // 0..100
): Uint8ClampedArray {
  const total = width * height;
  const alpha = new Uint8ClampedArray(total);
  alpha.fill(255);

  // Step 1: Collect border pixels and quantize into dominant background buckets
  const buckets = new Map<string, { r: number; g: number; b: number; count: number }>();
  const sampleBorderPixel = (x: number, y: number) => {
    const p = (y * width + x) * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const key = `${r >> 5},${g >> 5},${b >> 5}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.r += r;
      existing.g += g;
      existing.b += b;
      existing.count++;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
  };

  const borderThickness = Math.max(3, Math.round(Math.min(width, height) * 0.015));
  for (let x = 0; x < width; x += 2) {
    for (let t = 0; t < borderThickness; t++) {
      sampleBorderPixel(x, t);
      sampleBorderPixel(x, height - 1 - t);
    }
  }
  for (let y = 0; y < height; y += 2) {
    for (let t = 0; t < borderThickness; t++) {
      sampleBorderPixel(t, y);
      sampleBorderPixel(width - 1 - t, y);
    }
  }

  const bgClusters = Array.from(buckets.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map((b) => ({
      r: b.r / b.count,
      g: b.g / b.count,
      b: b.b / b.count,
    }));

  if (bgClusters.length === 0) return alpha;

  const minDistToBg = (r: number, g: number, b: number) => {
    let best = Infinity;
    for (let i = 0; i < bgClusters.length; i++) {
      const c = bgClusters[i];
      const d = colorDistance(r, g, b, c.r, c.g, c.b);
      if (d < best) best = d;
    }
    return best;
  };

  // strength 0..100 -> tolerance 35..175
  const bgTolerance = 35 + (strength / 100) * 140;
  const localStepTolerance = 18 + (strength / 100) * 32;

  // Step 2: BFS flood-fill from all 4 borders
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;

  const enqueueIfBg = (x: number, y: number) => {
    const idx = y * width + x;
    if (visited[idx]) return;
    const p = idx * 4;
    const d = minDistToBg(data[p], data[p + 1], data[p + 2]);
    if (d <= bgTolerance * 1.15) {
      visited[idx] = 1;
      alpha[idx] = 0;
      queue[qTail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    enqueueIfBg(x, 0);
    enqueueIfBg(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    enqueueIfBg(0, y);
    enqueueIfBg(width - 1, y);
  }

  const dxArr = [-1, 1, 0, 0];
  const dyArr = [0, 0, -1, 1];

  while (qHead < qTail) {
    const currIdx = queue[qHead++];
    const cx = currIdx % width;
    const cy = (currIdx - cx) / width;
    const cp = currIdx * 4;
    const cr = data[cp];
    const cg = data[cp + 1];
    const cb = data[cp + 2];

    for (let k = 0; k < 4; k++) {
      const nx = cx + dxArr[k];
      const ny = cy + dyArr[k];
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nIdx = ny * width + nx;
      if (visited[nIdx]) continue;

      const np = nIdx * 4;
      const nr = data[np];
      const ng = data[np + 1];
      const nb = data[np + 2];

      const distToPalette = minDistToBg(nr, ng, nb);
      const distToCurr = colorDistance(cr, cg, cb, nr, ng, nb);

      if (
        distToPalette <= bgTolerance ||
        (distToPalette <= bgTolerance * 1.35 && distToCurr <= localStepTolerance)
      ) {
        visited[nIdx] = 1;
        alpha[nIdx] = 0;
        queue[qTail++] = nIdx;
      }
    }
  }

  // Step 3: Knock out enclosed background holes matching dominant border color closely
  const primary = bgClusters[0];
  const holeTolerance = bgTolerance * 0.55;
  for (let i = 0; i < total; i++) {
    if (alpha[i] === 0) continue;
    const p = i * 4;
    if (colorDistance(data[p], data[p + 1], data[p + 2], primary.r, primary.g, primary.b) <= holeTolerance) {
      alpha[i] = 0;
    }
  }

  cleanAndFeatherAlpha(alpha, width, height);
  return alpha;
}

/**
 * Remove background from an image or canvas and return a tightly cropped transparent PNG cutout.
 */
export function createTransparentCutout(
  source: HTMLCanvasElement | HTMLImageElement,
  srcW: number,
  srcH: number,
  mode: CutoutMode,
  strength: number
): CutoutResult {
  const { canvas: workCanvas, ctx: workCtx, width, height } = prepareSourceCanvas(
    source,
    srcW,
    srcH
  );
  const imgData = workCtx.getImageData(0, 0, width, height);
  const data = imgData.data;

  const alpha =
    mode === 'paper'
      ? runPaperCutout(data, width, height, strength)
      : runPhotoCutout(data, width, height, strength);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let fgCount = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const a = alpha[idx];
      data[idx * 4 + 3] = a;
      if (a > 24) {
        fgCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  workCtx.putImageData(imgData, 0, 0);

  // If cutout removed almost everything, keep full transparent canvas safely
  if (maxX < minX || maxY < minY || fgCount < 20) {
    return {
      canvas: workCanvas,
      dataUrl: workCanvas.toDataURL('image/png'),
      width,
      height,
      foregroundRatio: fgCount / (width * height),
    };
  }

  const pad = 12;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const ex = Math.min(width - 1, maxX + pad);
  const ey = Math.min(height - 1, maxY + pad);
  const cropW = ex - sx + 1;
  const cropH = ey - sy + 1;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = cropW;
  outCanvas.height = cropH;
  const outCtx = outCanvas.getContext('2d')!;
  outCtx.drawImage(workCanvas, sx, sy, cropW, cropH, 0, 0, cropW, cropH);

  return {
    canvas: outCanvas,
    dataUrl: outCanvas.toDataURL('image/png'),
    width: cropW,
    height: cropH,
    foregroundRatio: fgCount / (width * height),
  };
}

/**
 * Trigger a browser download of a transparent PNG cutout.
 */
export function downloadCutoutPng(dataUrl: string, filenamePrefix = 'nukki-character'): void {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${filenamePrefix}-${stamp}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
