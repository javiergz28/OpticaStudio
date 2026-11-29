import {
  type BackgroundSegmentationSettings,
  type ColorAdjustments,
  type FrameFitMode,
  type OverlayBranding,
  type RotationDeg,
} from '../types/camera';
import {
  type LayerProcessing,
  type SceneLayer,
  type StudioSource,
} from '../types/studio';
import {
  clearBackgroundCalibration,
  createCanvasProcessingContext,
  disposeCanvasProcessingContext,
  renderCameraFrame,
  resetCanvasProcessingState,
  triggerBackgroundCalibration,
  type CanvasProcessingContextOptions,
  type CanvasProcessingContextState,
  type RenderPipelineOptions,
} from '../utils/canvasProcessor';
import type { ProcessedLayerSurface, TexImageSourceLike } from './programCompositor';
import { createDefaultLayerProcessing } from './sceneEngine';

export interface LayerSensorTransformOverrides {
  mirror?: boolean;
  flipVertical?: boolean;
  rotation?: RotationDeg;
  fitMode?: FrameFitMode;
  zoom?: number;
  panX?: number;
  panY?: number;
}

export interface VideoInputSourceLike extends TexImageSourceLike {
  videoWidth: number;
  videoHeight: number;
  readyState: number;
  currentTime: number;
  paused?: boolean;
  ended?: boolean;
  srcObject?: unknown;
  currentSrc?: string;
  src?: string;
}

export interface ProcessingOutputSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
}

export type FrameRenderDelegate = (
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLCanvasElement,
  srcW: number,
  srcH: number,
  options: RenderPipelineOptions,
  screenSource?: { el: HTMLVideoElement; w: number; h: number } | null,
  onCalibrated?: () => void,
  dualCamSource?: { el: HTMLVideoElement; w: number; h: number; mirror: boolean } | null,
  context?: CanvasProcessingContextState
) => boolean;

export interface ProcessingContext {
  readonly key: string;
  readonly sourceId: string;
  readonly layerId: string | null;
  readonly canvasContext: CanvasProcessingContextState;
  outputCanvas: HTMLCanvasElement | null;
  outputCtx: CanvasRenderingContext2D | null;
  frameVersion: number;
  lastStreamIdentity: string | null;
  lastFrameToken: string | null;
  lastConfigSignature: string | null;
  lastProcessedFrame: ProcessedLayerSurface | null;
  lastError: string | null;
  disposed: boolean;
  readonly pipelineOptions: RenderPipelineOptions;
}

export interface ProcessLayerRequest {
  source: StudioSource;
  layer: SceneLayer;
  processing: LayerProcessing;
  videoElement: VideoInputSourceLike | null;
  streamIdentity?: string | null;
  rVfcSeq?: number;
  sensorOverrides?: LayerSensorTransformOverrides;
  customBackgroundUrl?: string;
  forceReprocess?: boolean;
  onCalibrated?: (contextKey: string, source: StudioSource, layer: SceneLayer) => void;
}

export interface ProcessLayerResult {
  contextKey: string;
  targetKey: string;
  processed: ProcessedLayerSurface | null;
  skippedSameFrame: boolean;
  passthruRaw: boolean;
  error: string | null;
}

export interface ProcessingContextRegistryOptions {
  contextOptions?: CanvasProcessingContextOptions;
  outputSurfaceFactory?: () => ProcessingOutputSurface;
  frameRenderer?: FrameRenderDelegate;
  canvasContextFactory?: (
    key: string,
    options?: CanvasProcessingContextOptions
  ) => CanvasProcessingContextState;
}

const EMPTY_BRANDING: OverlayBranding = {
  showTimestamp: false,
  showLowerThird: false,
  lowerThirdName: '',
  lowerThirdTitle: '',
  cinemaFrame: false,
};

function defaultOutputSurfaceFactory(): ProcessingOutputSurface {
  if (typeof document === 'undefined') {
    throw new Error('Cannot create default HTMLCanvasElement without DOM.');
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  return { canvas, ctx };
}

function createReusablePipelineOptions(): RenderPipelineOptions {
  const def = createDefaultLayerProcessing();
  return {
    width: 1280,
    height: 720,
    mirror: false,
    flipVertical: false,
    rotation: 0,
    fitMode: 'cover',
    zoom: 1,
    panX: 0,
    panY: 0,
    filterId: def.filterId,
    effectId: def.effectId,
    adjustments: { ...def.adjustments },
    focus: { ...def.focus },
    stabilization: { ...def.stabilization },
    background: {
      mode: 'none',
      useAi: def.background.useAi,
      solidColor: def.background.solidColor,
      imageId: def.background.imageId,
      customImageUrl: null,
      sensitivity: def.background.sensitivity,
      edgeSoftness: def.background.edgeSoftness,
      blurAmount: def.background.blurAmount,
      hasCalibratedBg: false,
    },
    branding: { ...EMPTY_BRANDING },
    abSplitEnabled: false,
    abSplitPosition: 0.5,
    cameraOnlyAlpha: true,
  };
}

/**
 * Determina qué tipos de fuente son elegibles para el pipeline de procesamiento por capa
 * (`canvasProcessor` / `webglEffects` / `aiVision` / `SubjectMatte`).
 * Excluye estrictamente pantallas compartidas, ventanas, gráficos estáticos y fuentes de audio.
 */
export function isEligibleForLayerProcessing(
  kind: StudioSource['kind'] | undefined | null
): boolean {
  return kind === 'camera' || kind === 'video-file';
}

export function resolveProcessingContextKey(
  layer: Pick<SceneLayer, 'id' | 'sourceId' | 'overrideSourceProcessing'>,
  source: Pick<StudioSource, 'id'>
): string {
  return layer.overrideSourceProcessing ? `layer:${layer.id}` : `source:${source.id}`;
}

export function resolveProcessedSurfaceTargetKey(
  layer: Pick<SceneLayer, 'id' | 'sourceId' | 'overrideSourceProcessing'>,
  source: Pick<StudioSource, 'id'>
): string {
  return layer.overrideSourceProcessing ? layer.id : source.id;
}

export function hasNonDefaultColorAdjustments(adjustments: ColorAdjustments): boolean {
  return (
    adjustments.brightness !== 0 ||
    adjustments.contrast !== 0 ||
    adjustments.saturation !== 0 ||
    adjustments.temperature !== 0 ||
    adjustments.softSkin !== 0 ||
    adjustments.vignette !== 0
  );
}

export function needsLayerProcessing(
  processing: LayerProcessing,
  sensorOverrides?: LayerSensorTransformOverrides
): boolean {
  return Boolean(
    processing.filterId !== 'none' ||
      processing.effectId !== 'none' ||
      hasNonDefaultColorAdjustments(processing.adjustments) ||
      processing.stabilization.enabled ||
      processing.focus.apertureBlur > 0 ||
      processing.focus.mode === 'manual' ||
      processing.focus.peakingEnabled ||
      processing.background.mode !== 'none' ||
      sensorOverrides?.mirror ||
      sensorOverrides?.flipVertical ||
      (sensorOverrides?.rotation ?? 0) !== 0 ||
      (sensorOverrides?.zoom ?? 1) > 1.01
  );
}

export function resolveVideoStreamIdentity(
  sourceId: string,
  videoEl: VideoInputSourceLike | null,
  explicitIdentity?: string | null
): string {
  if (explicitIdentity) return `${sourceId}:${explicitIdentity}`;
  if (!videoEl) return `${sourceId}:none`;
  const srcObj = videoEl.srcObject as { id?: string } | null | undefined;
  if (srcObj && typeof srcObj.id === 'string' && srcObj.id.length > 0) {
    return `${sourceId}:stream:${srcObj.id}`;
  }
  const url = videoEl.currentSrc || videoEl.src || '';
  if (url) return `${sourceId}:url:${url}`;
  return `${sourceId}:el:${videoEl.videoWidth}x${videoEl.videoHeight}`;
}

export function computeVideoFrameToken(
  videoEl: VideoInputSourceLike,
  rVfcSeq?: number
): string {
  const rvfc = typeof rVfcSeq === 'number' && Number.isFinite(rVfcSeq) ? rVfcSeq : -1;
  const ct = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime.toFixed(6) : '0';
  return `${rvfc}|${videoEl.videoWidth}x${videoEl.videoHeight}|${videoEl.readyState}|${ct}|${Boolean(
    videoEl.paused
  )}`;
}

export function computeProcessingConfigSignature(
  processing: LayerProcessing,
  width: number,
  height: number,
  hasCalibratedBg: boolean,
  customBackgroundUrl: string | undefined,
  sensorOverrides?: LayerSensorTransformOverrides
): string {
  const adj = processing.adjustments;
  const foc = processing.focus;
  const stb = processing.stabilization;
  const bg = processing.background;
  const rot = sensorOverrides?.rotation ?? 0;
  const mirror = Boolean(sensorOverrides?.mirror);
  const flipV = Boolean(sensorOverrides?.flipVertical);
  const fitMode = sensorOverrides?.fitMode ?? 'cover';
  const zoom = (sensorOverrides?.zoom ?? 1).toFixed(3);
  const panX = (sensorOverrides?.panX ?? 0).toFixed(3);
  const panY = (sensorOverrides?.panY ?? 0).toFixed(3);

  return [
    width,
    height,
    mirror ? 1 : 0,
    flipV ? 1 : 0,
    rot,
    fitMode,
    zoom,
    panX,
    panY,
    processing.filterId,
    processing.effectId,
    adj.brightness,
    adj.contrast,
    adj.saturation,
    adj.temperature,
    adj.softSkin,
    adj.vignette,
    adj.effectIntensity,
    stb.enabled ? 1 : 0,
    stb.strength,
    foc.mode,
    foc.areaX.toFixed(3),
    foc.areaY.toFixed(3),
    foc.areaSize,
    foc.manualDistance,
    foc.apertureBlur,
    foc.peakingEnabled ? 1 : 0,
    foc.aiTrackingEnabled ? 1 : 0,
    foc.aiAutoFocus ? 1 : 0,
    bg.mode,
    bg.useAi ? 1 : 0,
    bg.solidColor,
    bg.imageId,
    customBackgroundUrl ?? bg.customAssetRef ?? '',
    bg.sensitivity,
    bg.edgeSoftness,
    bg.blurAmount,
    hasCalibratedBg ? 1 : 0,
  ].join('|');
}

function syncPipelineOptions(
  target: RenderPipelineOptions,
  procW: number,
  procH: number,
  processing: LayerProcessing,
  hasCalibratedBg: boolean,
  customBackgroundUrl: string | undefined,
  sensorOverrides?: LayerSensorTransformOverrides
): void {
  target.width = procW;
  target.height = procH;
  target.mirror = Boolean(sensorOverrides?.mirror);
  target.flipVertical = Boolean(sensorOverrides?.flipVertical);
  target.rotation = sensorOverrides?.rotation ?? 0;
  target.fitMode = sensorOverrides?.fitMode ?? 'cover';
  target.zoom = sensorOverrides?.zoom ?? 1;
  target.panX = sensorOverrides?.panX ?? 0;
  target.panY = sensorOverrides?.panY ?? 0;
  target.filterId = processing.filterId;
  target.effectId = processing.effectId;

  Object.assign(target.adjustments, processing.adjustments);
  Object.assign(target.focus, processing.focus);
  Object.assign(target.stabilization, processing.stabilization);

  const targetBg: BackgroundSegmentationSettings = target.background;
  targetBg.mode = processing.background.mode as BackgroundSegmentationSettings['mode'];
  targetBg.useAi = processing.background.useAi;
  targetBg.solidColor = processing.background.solidColor;
  targetBg.imageId = processing.background.imageId;
  targetBg.customImageUrl = customBackgroundUrl ?? processing.background.customAssetRef ?? null;
  targetBg.sensitivity = processing.background.sensitivity;
  targetBg.edgeSoftness = processing.background.edgeSoftness;
  targetBg.blurAmount = processing.background.blurAmount;
  targetBg.hasCalibratedBg = hasCalibratedBg;
}

/**
 * Registro determinista de contextos independientes de procesamiento audiovisual por `sourceId`
 * (por defecto `'source:' + sourceId`) o por `layerId` (`'layer:' + layerId`) cuando
 * `layer.overrideSourceProcessing === true`.
 */
export class ProcessingContextRegistry {
  private readonly contexts = new Map<string, ProcessingContext>();
  private readonly contextOptions?: CanvasProcessingContextOptions;
  private readonly outputSurfaceFactory: () => ProcessingOutputSurface;
  private readonly frameRenderer: FrameRenderDelegate;
  private readonly canvasContextFactory: (
    key: string,
    options?: CanvasProcessingContextOptions
  ) => CanvasProcessingContextState;

  constructor(options?: ProcessingContextRegistryOptions) {
    this.contextOptions = options?.contextOptions;
    this.outputSurfaceFactory = options?.outputSurfaceFactory ?? defaultOutputSurfaceFactory;
    this.frameRenderer = options?.frameRenderer ?? renderCameraFrame;
    this.canvasContextFactory =
      options?.canvasContextFactory ?? createCanvasProcessingContext;
  }

  get size(): number {
    return this.contexts.size;
  }

  listContextKeys(): string[] {
    return Array.from(this.contexts.keys());
  }

  getContext(key: string): ProcessingContext | null {
    return this.contexts.get(key) ?? null;
  }

  getOrCreateContext(
    key: string,
    meta: { sourceId: string; layerId?: string | null }
  ): ProcessingContext {
    const existing = this.contexts.get(key);
    if (existing && !existing.disposed) {
      return existing;
    }

    const created: ProcessingContext = {
      key,
      sourceId: meta.sourceId,
      layerId: meta.layerId ?? null,
      canvasContext: this.canvasContextFactory(key, this.contextOptions),
      outputCanvas: null,
      outputCtx: null,
      frameVersion: 0,
      lastStreamIdentity: null,
      lastFrameToken: null,
      lastConfigSignature: null,
      lastProcessedFrame: null,
      lastError: null,
      disposed: false,
      pipelineOptions: createReusablePipelineOptions(),
    };
    this.contexts.set(key, created);
    return created;
  }

  triggerCalibration(key: string): boolean {
    const ctx = this.contexts.get(key);
    if (!ctx || ctx.disposed) return false;
    triggerBackgroundCalibration(ctx.canvasContext);
    ctx.lastFrameToken = null;
    return true;
  }

  clearCalibration(key: string): boolean {
    const ctx = this.contexts.get(key);
    if (!ctx || ctx.disposed) return false;
    clearBackgroundCalibration(ctx.canvasContext);
    ctx.lastFrameToken = null;
    return true;
  }

  invalidateContext(key: string): void {
    const ctx = this.contexts.get(key);
    if (!ctx || ctx.disposed) return;
    resetCanvasProcessingState(ctx.canvasContext);
    ctx.lastStreamIdentity = null;
    ctx.lastFrameToken = null;
    ctx.lastConfigSignature = null;
    ctx.lastProcessedFrame = null;
    ctx.lastError = null;
  }

  /**
   * Resetea el estado temporal y caché de frames de todos los contextos asociados a un `sourceId`
   * (incluyendo `'source:' + sourceId` y cualquier `'layer:*'` derivado de la misma fuente).
   */
  invalidateSource(sourceId: string): void {
    for (const ctx of this.contexts.values()) {
      if (ctx.sourceId === sourceId && !ctx.disposed) {
        this.invalidateContext(ctx.key);
      }
    }
  }

  disposeContext(key: string): void {
    const ctx = this.contexts.get(key);
    if (!ctx) return;

    if (!ctx.disposed) {
      disposeCanvasProcessingContext(ctx.canvasContext);
      if (ctx.outputCanvas) {
        ctx.outputCanvas.width = 0;
        ctx.outputCanvas.height = 0;
      }
      ctx.outputCanvas = null;
      ctx.outputCtx = null;
      ctx.lastProcessedFrame = null;
      ctx.lastStreamIdentity = null;
      ctx.lastFrameToken = null;
      ctx.lastConfigSignature = null;
      ctx.disposed = true;
    }
    this.contexts.delete(key);
  }

  pruneUnusedContexts(activeKeys: Set<string>): number {
    let disposedCount = 0;
    for (const key of Array.from(this.contexts.keys())) {
      if (!activeKeys.has(key)) {
        this.disposeContext(key);
        disposedCount += 1;
      }
    }
    return disposedCount;
  }

  disposeAll(): void {
    for (const key of Array.from(this.contexts.keys())) {
      this.disposeContext(key);
    }
  }

  processLayer(req: ProcessLayerRequest): ProcessLayerResult {
    const { source, layer, processing, videoElement, sensorOverrides } = req;
    const contextKey = resolveProcessingContextKey(layer, source);
    const targetKey = resolveProcessedSurfaceTargetKey(layer, source);

    if (!isEligibleForLayerProcessing(source.kind)) {
      return {
        contextKey,
        targetKey,
        processed: null,
        skippedSameFrame: false,
        passthruRaw: true,
        error: null,
      };
    }

    const vidReady = Boolean(
      videoElement &&
        videoElement.readyState >= 2 &&
        videoElement.videoWidth > 0 &&
        videoElement.videoHeight > 0
    );

    if (!vidReady || !videoElement) {
      return {
        contextKey,
        targetKey,
        processed: null,
        skippedSameFrame: false,
        passthruRaw: true,
        error: null,
      };
    }

    const needsProc = needsLayerProcessing(processing, sensorOverrides);
    if (!needsProc) {
      const existing = this.contexts.get(contextKey);
      if (existing && !existing.disposed) {
        resetCanvasProcessingState(existing.canvasContext);
        existing.lastFrameToken = null;
        existing.lastConfigSignature = null;
        existing.lastProcessedFrame = null;
        existing.lastError = null;
      }
      return {
        contextKey,
        targetKey,
        processed: null,
        skippedSameFrame: false,
        passthruRaw: true,
        error: null,
      };
    }

    const ctx = this.getOrCreateContext(contextKey, {
      sourceId: source.id,
      layerId: layer.overrideSourceProcessing ? layer.id : null,
    });

    const streamIdentity = resolveVideoStreamIdentity(
      source.id,
      videoElement,
      req.streamIdentity
    );

    if (ctx.lastStreamIdentity !== null && ctx.lastStreamIdentity !== streamIdentity) {
      resetCanvasProcessingState(ctx.canvasContext);
      ctx.lastFrameToken = null;
      ctx.lastProcessedFrame = null;
      ctx.lastError = null;
    }

    const bSrcW = videoElement.videoWidth;
    const bSrcH = videoElement.videoHeight;
    const rot = sensorOverrides?.rotation ?? 0;
    const swapDims = rot === 90 || rot === 270;
    const effectiveSrcW = swapDims ? bSrcH : bSrcW;
    const effectiveSrcH = swapDims ? bSrcW : bSrcH;
    const procW = Math.min(processing.background.mode === 'transparent' ? 1920 : 1280, effectiveSrcW);
    const procH = Math.max(1, Math.round(procW * (effectiveSrcH / Math.max(1, effectiveSrcW))));

    const hasCalibratedBg = Boolean(ctx.canvasContext.calibratedBgYCbCr);
    const frameToken = computeVideoFrameToken(videoElement, req.rVfcSeq);
    const configSignature = computeProcessingConfigSignature(
      processing,
      procW,
      procH,
      hasCalibratedBg,
      req.customBackgroundUrl,
      sensorOverrides
    );

    const shouldSkipSameFrame =
      !req.forceReprocess &&
      !ctx.canvasContext.requestCalibrateNextFrame &&
      ctx.lastProcessedFrame !== null &&
      ctx.lastStreamIdentity === streamIdentity &&
      ctx.lastFrameToken === frameToken &&
      ctx.lastConfigSignature === configSignature;

    if (shouldSkipSameFrame) {
      return {
        contextKey,
        targetKey,
        processed: ctx.lastProcessedFrame,
        skippedSameFrame: true,
        passthruRaw: false,
        error: ctx.lastError,
      };
    }

    if (!ctx.outputCanvas) {
      const surface = this.outputSurfaceFactory();
      ctx.outputCanvas = surface.canvas;
      ctx.outputCtx = surface.ctx;
    }
    if (ctx.outputCanvas.width !== procW || ctx.outputCanvas.height !== procH) {
      ctx.outputCanvas.width = procW;
      ctx.outputCanvas.height = procH;
    }

    const outCtx = ctx.outputCtx;
    if (!outCtx) {
      return {
        contextKey,
        targetKey,
        processed: null,
        skippedSameFrame: false,
        passthruRaw: true,
        error: 'Contexto 2D de salida no disponible.',
      };
    }

    syncPipelineOptions(
      ctx.pipelineOptions,
      procW,
      procH,
      processing,
      hasCalibratedBg,
      req.customBackgroundUrl,
      sensorOverrides
    );

    try {
      const hasTransparentSubject = this.frameRenderer(
        outCtx,
        videoElement as unknown as HTMLVideoElement,
        bSrcW,
        bSrcH,
        ctx.pipelineOptions,
        null,
        req.onCalibrated
          ? () => {
              req.onCalibrated?.(contextKey, source, layer);
            }
          : undefined,
        null,
        ctx.canvasContext
      );

      ctx.frameVersion += 1;
      const postCalibratedBg = Boolean(ctx.canvasContext.calibratedBgYCbCr);
      const finalConfigSignature =
        postCalibratedBg !== hasCalibratedBg
          ? computeProcessingConfigSignature(
              processing,
              procW,
              procH,
              postCalibratedBg,
              req.customBackgroundUrl,
              sensorOverrides
            )
          : configSignature;

      const surfaceFrame: ProcessedLayerSurface = {
        surface: ctx.outputCanvas as unknown as TexImageSourceLike,
        width: procW,
        height: procH,
        alphaMode: hasTransparentSubject ? 'premultiplied' : 'straight',
        frameVersion: ctx.frameVersion,
        hasTransparentSubject,
      };

      ctx.lastStreamIdentity = streamIdentity;
      ctx.lastFrameToken = frameToken;
      ctx.lastConfigSignature = finalConfigSignature;
      ctx.lastProcessedFrame = surfaceFrame;
      ctx.lastError = null;

      return {
        contextKey,
        targetKey,
        processed: surfaceFrame,
        skippedSameFrame: false,
        passthruRaw: false,
        error: null,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error al procesar fotograma en contexto aislado.';
      ctx.lastError = message;
      return {
        contextKey,
        targetKey,
        processed: null,
        skippedSameFrame: false,
        passthruRaw: true,
        error: message,
      };
    }
  }
}
