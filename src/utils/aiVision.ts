import {
  FaceDetector,
  FilesetResolver,
  ImageSegmenter,
} from '@mediapipe/tasks-vision';
import type { AiSubjectBox, AiVisionStatus } from '../types/camera';
import { SubjectMatte, refineGuidedAlpha } from './subjectMatte';

type WasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

const LOCAL_WASM_PATH = '/mediapipe/wasm';
const CDN_WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm';

const SEGMENTER_LOCAL_MODEL = '/mediapipe/models/selfie_segmenter_landscape.tflite';
const SEGMENTER_CDN_MODEL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite';

const FACE_LOCAL_MODEL = '/mediapipe/models/blaze_face_short_range.tflite';
const FACE_CDN_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/latest/blaze_face_short_range.tflite';

let visionFilesetPromise: Promise<WasmFileset> | null = null;
let segmenterInstance: ImageSegmenter | null = null;
let segmenterPromise: Promise<ImageSegmenter | null> | null = null;
let segmenterStatus: AiVisionStatus = 'idle';
let lastSegmentFailureAt = -Infinity;
let preferCpuSegmenter = false;

let faceDetectorInstance: FaceDetector | null = null;
let faceDetectorPromise: Promise<FaceDetector | null> | null = null;
let faceDetectorStatus: AiVisionStatus = 'idle';

const statusListeners = new Set<() => void>();

function notifyStatusChange() {
  statusListeners.forEach((cb) => cb());
}

export function subscribeAiStatus(cb: () => void): () => void {
  statusListeners.add(cb);
  return () => statusListeners.delete(cb);
}

export function getAiVisionStatus(): {
  segmenter: AiVisionStatus;
  detector: AiVisionStatus;
} {
  return {
    segmenter: segmenterStatus,
    detector: faceDetectorStatus,
  };
}

async function getVisionFileset(): Promise<WasmFileset> {
  if (!visionFilesetPromise) {
    visionFilesetPromise = FilesetResolver.forVisionTasks(LOCAL_WASM_PATH).catch(() =>
      FilesetResolver.forVisionTasks(CDN_WASM_PATH)
    ).catch((error) => { visionFilesetPromise = null; throw error; });
  }
  return visionFilesetPromise;
}

async function createSegmenterWithFallback(
  vision: WasmFileset,
  modelPath: string
): Promise<ImageSegmenter> {
  try {
    if (preferCpuSegmenter) throw new Error('CPU recovery');
    return await ImageSegmenter.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: modelPath,
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
  } catch {
    return await ImageSegmenter.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: modelPath,
        delegate: 'CPU',
      },
      runningMode: 'VIDEO',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
  }
}

async function createFaceDetectorWithFallback(
  vision: WasmFileset,
  modelPath: string
): Promise<FaceDetector> {
  try {
    return await FaceDetector.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: modelPath,
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.48,
      minSuppressionThreshold: 0.3,
    });
  } catch {
    return await FaceDetector.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: modelPath,
        delegate: 'CPU',
      },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.48,
      minSuppressionThreshold: 0.3,
    });
  }
}

export function ensureAiSegmenter(): Promise<ImageSegmenter | null> {
  if (segmenterInstance) return Promise.resolve(segmenterInstance);
  if (segmenterPromise) return segmenterPromise;
  if (performance.now() - lastSegmentFailureAt < 1500) return Promise.resolve(null);

  segmenterStatus = 'loading';
  notifyStatusChange();

  segmenterPromise = (async () => {
    try {
      const vision = await getVisionFileset();
      try {
        segmenterInstance = await createSegmenterWithFallback(vision, SEGMENTER_LOCAL_MODEL);
      } catch {
        segmenterInstance = await createSegmenterWithFallback(vision, SEGMENTER_CDN_MODEL);
      }
      segmenterStatus = 'ready';
      notifyStatusChange();
      return segmenterInstance;
    } catch {
      segmenterStatus = 'error';
      lastSegmentFailureAt = performance.now();
      segmenterPromise = null;
      notifyStatusChange();
      return null;
    }
  })();

  return segmenterPromise;
}

export function ensureAiFaceDetector(): Promise<FaceDetector | null> {
  if (faceDetectorInstance) return Promise.resolve(faceDetectorInstance);
  if (faceDetectorPromise) return faceDetectorPromise;

  faceDetectorStatus = 'loading';
  notifyStatusChange();

  faceDetectorPromise = (async () => {
    try {
      const vision = await getVisionFileset();
      try {
        faceDetectorInstance = await createFaceDetectorWithFallback(vision, FACE_LOCAL_MODEL);
      } catch {
        faceDetectorInstance = await createFaceDetectorWithFallback(vision, FACE_CDN_MODEL);
      }
      faceDetectorStatus = 'ready';
      notifyStatusChange();
      return faceDetectorInstance;
    } catch {
      faceDetectorStatus = 'error';
      faceDetectorPromise = null;
      notifyStatusChange();
      return null;
    }
  })();

  return faceDetectorPromise;
}

let lastSegTs = 0;
let lastDetTs = 0;

export interface AiVisionRuntimeAdapter {
  segment?: (
    inputCanvas: HTMLCanvasElement,
    timestampMs: number
  ) => { alpha: Float32Array; width: number; height: number } | null;
  detect?: (
    inputCanvas: HTMLCanvasElement,
    timestampMs: number
  ) => AiSubjectBox[];
}

export interface AiVisionContextState {
  id: string;
  subjectMatte: SubjectMatte;
  matteSource: object | null;
  matteGeometry: string;
  segInputCanvas: HTMLCanvasElement | null;
  segInputCtx: CanvasRenderingContext2D | null;
  segOutCanvas: HTMLCanvasElement | null;
  segOutCtx: CanvasRenderingContext2D | null;
  segOutImgData: ImageData | null;
  guideCanvas: HTMLCanvasElement | null;
  guideCtx: CanvasRenderingContext2D | null;
  refinedCanvas: HTMLCanvasElement | null;
  refinedCtx: CanvasRenderingContext2D | null;
  refinedData: ImageData | null;
  detInputCanvas: HTMLCanvasElement | null;
  detInputCtx: CanvasRenderingContext2D | null;
  segmenterFailed: boolean;
  lastFailureAt: number;
  lastErrorMessage: string | null;
  disposed: boolean;
  adapter: AiVisionRuntimeAdapter | null;
}

export function createAiVisionContext(
  id: string,
  adapter: AiVisionRuntimeAdapter | null = null
): AiVisionContextState {
  return {
    id,
    subjectMatte: new SubjectMatte(),
    matteSource: null,
    matteGeometry: '',
    segInputCanvas: null,
    segInputCtx: null,
    segOutCanvas: null,
    segOutCtx: null,
    segOutImgData: null,
    guideCanvas: null,
    guideCtx: null,
    refinedCanvas: null,
    refinedCtx: null,
    refinedData: null,
    detInputCanvas: null,
    detInputCtx: null,
    segmenterFailed: false,
    lastFailureAt: -Infinity,
    lastErrorMessage: null,
    disposed: false,
    adapter,
  };
}

const legacyAiContext = createAiVisionContext('legacy:primary');

export function getLegacyAiVisionContext(): AiVisionContextState {
  return legacyAiContext;
}

export function isAiContextSegmenterFailed(
  ctxState: AiVisionContextState = legacyAiContext
): boolean {
  return ctxState.segmenterFailed;
}

export function recoverAiContext(ctxState: AiVisionContextState = legacyAiContext): void {
  ctxState.segmenterFailed = false;
  ctxState.lastFailureAt = -Infinity;
  ctxState.lastErrorMessage = null;
  ctxState.subjectMatte.reset();
}

function resetCanvasSlot(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export function disposeAiContextState(ctxState: AiVisionContextState): void {
  ctxState.subjectMatte.reset();
  ctxState.matteSource = null;
  ctxState.matteGeometry = '';
  resetCanvasSlot(ctxState.segInputCanvas);
  resetCanvasSlot(ctxState.segOutCanvas);
  resetCanvasSlot(ctxState.guideCanvas);
  resetCanvasSlot(ctxState.refinedCanvas);
  resetCanvasSlot(ctxState.detInputCanvas);
  ctxState.segInputCanvas = null;
  ctxState.segInputCtx = null;
  ctxState.segOutCanvas = null;
  ctxState.segOutCtx = null;
  ctxState.segOutImgData = null;
  ctxState.guideCanvas = null;
  ctxState.guideCtx = null;
  ctxState.refinedCanvas = null;
  ctxState.refinedCtx = null;
  ctxState.refinedData = null;
  ctxState.detInputCanvas = null;
  ctxState.detInputCtx = null;
  ctxState.disposed = true;
}

export function disposeAiVision(): void {
  disposeAiContextState(legacyAiContext);
  legacyAiContext.disposed = false;
  legacyAiContext.segmenterFailed = false;
  legacyAiContext.lastFailureAt = -Infinity;
  legacyAiContext.lastErrorMessage = null;

  if (segmenterInstance) {
    try {
      segmenterInstance.close();
    } catch {
      // Ignore already closed segmenter
    }
    segmenterInstance = null;
  }
  if (faceDetectorInstance) {
    try {
      faceDetectorInstance.close();
    } catch {
      // Ignore already closed detector
    }
    faceDetectorInstance = null;
  }
  segmenterPromise = null;
  faceDetectorPromise = null;
  visionFilesetPromise = null;
  segmenterStatus = 'idle';
  faceDetectorStatus = 'idle';
  lastSegmentFailureAt = -Infinity;
  preferCpuSegmenter = false;
  notifyStatusChange();
}

function refineCameraMatte(
  ctxState: AiVisionContextState,
  source: HTMLCanvasElement,
  alpha: Float32Array,
  mw: number,
  mh: number
): HTMLCanvasElement | null {
  const scale = Math.min(1, 960 / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  if (w <= mw && h <= mh) return null;
  if (!ctxState.guideCanvas) {
    ctxState.guideCanvas = document.createElement('canvas');
    ctxState.guideCtx = ctxState.guideCanvas.getContext('2d', { willReadFrequently: true });
    ctxState.refinedCanvas = document.createElement('canvas');
    ctxState.refinedCtx = ctxState.refinedCanvas.getContext('2d');
  }
  if (!ctxState.guideCtx || !ctxState.refinedCtx || !ctxState.refinedCanvas) return null;
  if (ctxState.guideCanvas.width !== w || ctxState.guideCanvas.height !== h || !ctxState.refinedData) {
    ctxState.guideCanvas.width = ctxState.refinedCanvas.width = w;
    ctxState.guideCanvas.height = ctxState.refinedCanvas.height = h;
    ctxState.refinedData = ctxState.refinedCtx.createImageData(w, h);
  }
  ctxState.guideCtx.clearRect(0, 0, w, h);
  ctxState.guideCtx.imageSmoothingEnabled = true;
  ctxState.guideCtx.imageSmoothingQuality = 'high';
  ctxState.guideCtx.drawImage(source, 0, 0, w, h);
  const guide = ctxState.guideCtx.getImageData(0, 0, w, h).data;
  refineGuidedAlpha(alpha, mw, mh, guide, w, h, ctxState.refinedData.data);
  ctxState.refinedCtx.putImageData(ctxState.refinedData, 0, 0);
  return ctxState.refinedCanvas;
}

export function setAiSegmentationSource(
  source: object,
  geometry: string,
  ctxState: AiVisionContextState = legacyAiContext
): void {
  if (ctxState.matteSource !== source || ctxState.matteGeometry !== geometry) {
    ctxState.subjectMatte.reset();
    ctxState.matteSource = source;
    ctxState.matteGeometry = geometry;
  }
}

export function reportAiSegmentationFailure(
  error: unknown,
  ctxState: AiVisionContextState = legacyAiContext
): void {
  ctxState.subjectMatte.reset();
  ctxState.lastFailureAt = performance.now();
  ctxState.lastErrorMessage = error instanceof Error ? error.message : String(error);

  // Per-context failures in multi-source Studio mode stay isolated to that context
  // unless the failure originates from the dedicated Legacy singleton path.
  if (ctxState !== legacyAiContext) {
    ctxState.segmenterFailed = true;
    console.warn(`MediaPipe [${ctxState.id}]: recorte no disponible para esta fuente; se conserva el vídeo original.`, error);
    return;
  }

  ctxState.segmenterFailed = true;
  lastSegmentFailureAt = performance.now();
  preferCpuSegmenter = true;
  if (segmenterInstance) {
    try { segmenterInstance.close(); } catch { /* already released */ }
    segmenterInstance = null;
  }
  segmenterPromise = null;
  if (segmenterStatus !== 'error') {
    console.warn('MediaPipe: recorte no disponible; se conserva la cámara original.', error);
    segmenterStatus = 'error';
    notifyStatusChange();
  }
}

function writeMatteOutput(
  ctxState: AiVisionContextState,
  sourceCanvas: HTMLCanvasElement,
  conf: Float32Array,
  mw: number,
  mh: number,
  sensitivity: number,
  edgeSoftness: number,
  invertMask: boolean,
  ts: number,
  refineEdges: boolean
): HTMLCanvasElement | null {
  const total = mw * mh;
  if (!conf || conf.length < total) return null;

  if (!ctxState.segOutCanvas) {
    ctxState.segOutCanvas = document.createElement('canvas');
    ctxState.segOutCtx = ctxState.segOutCanvas.getContext('2d');
  }
  if (!ctxState.segOutCtx) return null;

  if (ctxState.segOutCanvas.width !== mw || ctxState.segOutCanvas.height !== mh || !ctxState.segOutImgData) {
    ctxState.segOutCanvas.width = mw;
    ctxState.segOutCanvas.height = mh;
    ctxState.segOutImgData = ctxState.segOutCtx.createImageData(mw, mh);
  }
  const alpha = ctxState.subjectMatte.update(conf, mw, mh, sensitivity, edgeSoftness, invertMask, ts);
  if (!alpha) return null;

  const out = ctxState.segOutImgData.data;
  for (let i = 0; i < total; i++) {
    const i4 = i * 4;
    out[i4] = 255;
    out[i4 + 1] = 255;
    out[i4 + 2] = 255;
    out[i4 + 3] = Math.round(alpha[i] * 255);
  }

  ctxState.segOutCtx.putImageData(ctxState.segOutImgData, 0, 0);
  const refined = refineEdges ? refineCameraMatte(ctxState, sourceCanvas, alpha, mw, mh) : null;
  return refined ?? ctxState.segOutCanvas;
}

/**
 * Runs MediaPipe neural Selfie Segmentation on an already-aligned source canvas
 * and returns a feathered RGBA alpha mask canvas matching the source aspect ratio.
 * Returns null while loading or on failure. Transparent mode must retain the real camera.
 */
export function segmentSubjectWithAi(
  sourceCanvas: HTMLCanvasElement,
  sensitivity: number,
  edgeSoftness: number,
  refineEdges = false,
  ctxState: AiVisionContextState = legacyAiContext
): HTMLCanvasElement | null {
  if (ctxState.disposed) return null;
  if (ctxState !== legacyAiContext && ctxState.segmenterFailed) return null;

  const hasAdapterSegment = Boolean(ctxState.adapter?.segment);
  if (!hasAdapterSegment && !segmenterInstance) {
    void ensureAiSegmenter();
    return null;
  }

  const srcW = sourceCanvas.width || 320;
  const srcH = sourceCanvas.height || 180;
  const scale = 384 / Math.max(srcW, srcH);
  const inW = Math.max(1, Math.round(srcW * scale));
  const inH = Math.max(1, Math.round(srcH * scale));

  if (!ctxState.segInputCanvas) {
    ctxState.segInputCanvas = document.createElement('canvas');
    ctxState.segInputCtx = ctxState.segInputCanvas.getContext('2d', { willReadFrequently: false });
  }
  if (ctxState.segInputCanvas.width !== inW || ctxState.segInputCanvas.height !== inH) {
    ctxState.segInputCanvas.width = inW;
    ctxState.segInputCanvas.height = inH;
  }
  if (!ctxState.segInputCtx) {
    reportAiSegmentationFailure('Canvas de inferencia no disponible', ctxState);
    return null;
  }

  ctxState.segInputCtx.drawImage(sourceCanvas, 0, 0, inW, inH);

  // Global monotonic clock across shared ImageSegmenter instance so interleaved streams never regress timestamps.
  const ts = Math.max(lastSegTs + 1, Math.round(performance.now()));
  lastSegTs = ts;

  if (ctxState.adapter?.segment) {
    try {
      const adapterRes = ctxState.adapter.segment(ctxState.segInputCanvas, ts);
      if (!adapterRes) {
        reportAiSegmentationFailure('Máscara de adaptador inválida', ctxState);
        return null;
      }
      const maskCanvas = writeMatteOutput(
        ctxState,
        sourceCanvas,
        adapterRes.alpha,
        adapterRes.width,
        adapterRes.height,
        sensitivity,
        edgeSoftness,
        false,
        ts,
        refineEdges
      );
      if (!maskCanvas) {
        reportAiSegmentationFailure('Máscara de confianza inválida', ctxState);
        return null;
      }
      return maskCanvas;
    } catch (error) {
      reportAiSegmentationFailure(error, ctxState);
      return null;
    }
  }

  let producedMask: HTMLCanvasElement | null = null;

  try {
    const activeSegmenter = segmenterInstance;
    if (!activeSegmenter) return null;
    const labels = activeSegmenter.getLabels();
    activeSegmenter.segmentForVideo(ctxState.segInputCanvas, ts, (result) => {
      const masks = result.confidenceMasks;
      if (!masks || masks.length === 0) return;

      let fgMask = masks[0];
      let invertMask = false;

      if (masks.length >= 2) {
        const personIdx = labels.findIndex((l) => l.toLowerCase() !== 'background');
        fgMask = masks[personIdx >= 0 && personIdx < masks.length ? personIdx : 1];
      } else if (labels[0]?.toLowerCase() === 'background') {
        invertMask = true;
      }

      const mw = fgMask.width;
      const mh = fgMask.height;
      const conf = fgMask.getAsFloat32Array();
      producedMask = writeMatteOutput(
        ctxState,
        sourceCanvas,
        conf,
        mw,
        mh,
        sensitivity,
        edgeSoftness,
        invertMask,
        ts,
        refineEdges
      );
    });
  } catch (error) {
    reportAiSegmentationFailure(error, ctxState);
    return null;
  }

  if (!producedMask) {
    reportAiSegmentationFailure('Máscara de confianza inválida', ctxState);
    return null;
  }
  return producedMask;
}

export function resetAiSegmentationTemporalBuffer(
  ctxState: AiVisionContextState = legacyAiContext
): void {
  ctxState.subjectMatte.reset();
  ctxState.matteSource = null;
  ctxState.matteGeometry = '';
}

/**
 * Runs MediaPipe neural FaceDetector on an aligned frame canvas and returns
 * normalized subject bounding boxes + eye-level auto-focus targets.
 */
export function detectSubjectsWithAi(
  sourceCanvas: HTMLCanvasElement,
  ctxState: AiVisionContextState = legacyAiContext
): AiSubjectBox[] {
  if (ctxState.disposed) return [];
  const hasAdapterDetect = Boolean(ctxState.adapter?.detect);
  if (!hasAdapterDetect && !faceDetectorInstance) {
    void ensureAiFaceDetector();
    return [];
  }

  const srcW = sourceCanvas.width || 320;
  const srcH = sourceCanvas.height || 180;
  const scale = 384 / Math.max(srcW, srcH);
  const inW = Math.max(1, Math.round(srcW * scale));
  const inH = Math.max(1, Math.round(srcH * scale));

  if (!ctxState.detInputCanvas) {
    ctxState.detInputCanvas = document.createElement('canvas');
    ctxState.detInputCtx = ctxState.detInputCanvas.getContext('2d', { willReadFrequently: false });
  }
  if (ctxState.detInputCanvas.width !== inW || ctxState.detInputCanvas.height !== inH) {
    ctxState.detInputCanvas.width = inW;
    ctxState.detInputCanvas.height = inH;
  }
  if (!ctxState.detInputCtx) return [];

  ctxState.detInputCtx.drawImage(sourceCanvas, 0, 0, inW, inH);

  // Global monotonic clock across shared FaceDetector instance
  const ts = Math.max(lastDetTs + 1, Math.round(performance.now()));
  lastDetTs = ts;

  if (ctxState.adapter?.detect) {
    try {
      return ctxState.adapter.detect(ctxState.detInputCanvas, ts);
    } catch {
      return [];
    }
  }

  try {
    const activeDetector = faceDetectorInstance;
    if (!activeDetector) return [];
    const res = activeDetector.detectForVideo(ctxState.detInputCanvas, ts);
    if (!res.detections || res.detections.length === 0) return [];

    const boxes: AiSubjectBox[] = res.detections
      .filter((d) => d.boundingBox && d.boundingBox.width > 0 && d.boundingBox.height > 0)
      .map((d) => {
        const bb = d.boundingBox!;
        const x = Math.max(0, Math.min(1, bb.originX / inW));
        const y = Math.max(0, Math.min(1, bb.originY / inH));
        const width = Math.max(0.02, Math.min(1 - x, bb.width / inW));
        const height = Math.max(0.02, Math.min(1 - y, bb.height / inH));
        const confidence = d.categories?.[0]?.score ?? 0.9;

        // Use eye keypoints when available for accurate optical focus lock
        let focusX = x + width * 0.5;
        let focusY = y + height * 0.38;
        if (d.keypoints && d.keypoints.length >= 2) {
          focusX = Math.max(0, Math.min(1, (d.keypoints[0].x + d.keypoints[1].x) * 0.5));
          focusY = Math.max(0, Math.min(1, (d.keypoints[0].y + d.keypoints[1].y) * 0.5));
        }

        return {
          x,
          y,
          width,
          height,
          confidence,
          focusX,
          focusY,
        };
      });

    // Primary largest subject first
    boxes.sort((a, b) => b.width * b.height - a.width * a.height);
    return boxes;
  } catch {
    return [];
  }
}
