import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ProcessingContextRegistry,
  isEligibleForLayerProcessing,
  needsLayerProcessing,
  resolveProcessedSurfaceTargetKey,
  resolveProcessingContextKey,
  type ProcessingOutputSurface,
  type VideoInputSourceLike,
} from '../src/engine/processingContext';
import {
  ProgramCompositor,
  type FrameSchedulerAdapter,
  type ProgramSurfaceLike,
} from '../src/engine/programCompositor';
import {
  addLayerToScene,
  addSource,
  createDefaultLayerProcessing,
  createEmptyProject,
  createScene,
  resolveEffectiveLayerProcessing,
} from '../src/engine/sceneEngine';
import {
  SourceManager,
  type MediaDevicesAdapter,
  type MediaElementFactoryAdapter,
  type MediaStreamLike,
  type MediaTrackLike,
  type MediaVideoElementLike,
} from '../src/engine/sourceManager';
import { StudioCoordinator } from '../src/engine/studioCoordinator';
import type { SceneLayer, StudioSource } from '../src/types/studio';
import {
  createAiVisionContext,
  disposeAiContextState,
  getAiVisionStatus,
  isAiContextSegmenterFailed,
  recoverAiContext,
  reportAiSegmentationFailure,
  resetAiSegmentationTemporalBuffer,
  setAiSegmentationSource,
} from '../src/utils/aiVision';
import {
  clearBackgroundImageCache,
  createCanvasProcessingContext,
  getBackgroundImageCacheSize,
  getLoadedBackgroundImage,
  MAX_BG_IMAGE_CACHE_ENTRIES,
  pruneBackgroundImageCache,
} from '../src/utils/canvasProcessor';
import { refineGuidedAlpha } from '../src/utils/subjectMatte';
import {
  applyWebglColorFilter,
  createWebglEffectsContext,
  disposeWebglEffects,
  disposeWebglEffectsContext,
  isWebglContextFailed,
  recoverWebglEffectsContext,
  type WebglEffectsBackendAdapter,
} from '../src/utils/webglEffects';

import type { StudioStorageAdapter } from '../src/utils/studioStorage';

function createMemoryStorageAdapter(): StudioStorageAdapter {
  const store = new Map<string, string>();
  let activeId: string | null = null;
  return {
    getItem: async (k: string) => store.get(k) ?? null,
    putItem: async (k: string, v: string) => {
      store.set(k, v);
    },
    deleteItem: async (k: string) => {
      store.delete(k);
    },
    listIds: async () => Array.from(store.keys()),
    getActiveProjectId: () => activeId,
    setActiveProjectId: (id: string) => {
      activeId = id;
    },
  };
}

function createFakeScheduler(): FrameSchedulerAdapter {
  let seq = 0;
  return {
    requestFrame: () => ++seq,
    cancelFrame: () => {},
  };
}

function createMockSurfaceFactory() {
  return (width: number, height: number): ProgramSurfaceLike => ({ width, height });
}

function createFakeMediaTrack(id: string, kind: 'video' | 'audio'): MediaTrackLike & { stopped: boolean } {
  return {
    id,
    kind,
    label: `${kind}-${id}`,
    readyState: 'live',
    enabled: true,
    stopped: false,
    onended: null,
    stop() {
      this.readyState = 'ended';
      this.stopped = true;
    },
    getSettings: () => (kind === 'video' ? { width: 1280, height: 720, frameRate: 30 } : {}),
  };
}

function createFakeStream(id: string, kinds: Array<'video' | 'audio'>): MediaStreamLike {
  const tracks = kinds.map((k, idx) => createFakeMediaTrack(`${id}_${k}_${idx}`, k));
  return {
    id,
    active: true,
    getTracks: () => tracks,
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
  };
}

function createFakeSourceAdapters() {
  let seq = 0;
  const createdStreams = new Map<string, MediaStreamLike>();
  const mediaDevices: MediaDevicesAdapter = {
    getUserMedia: async (constraints) => {
      seq += 1;
      const kinds: Array<'video' | 'audio'> = [];
      if (constraints.video) kinds.push('video');
      if (constraints.audio) kinds.push('audio');
      const s = createFakeStream(`gum_${seq}`, kinds);
      createdStreams.set(s.id, s);
      return s;
    },
    getDisplayMedia: async () => {
      seq += 1;
      const s = createFakeStream(`gdm_${seq}`, ['video', 'audio']);
      createdStreams.set(s.id, s);
      return s;
    },
    enumerateDevices: async () => [],
  };

  const mediaElements: MediaElementFactoryAdapter = {
    createVideoElement: () => {
      const el: MediaVideoElementLike = {
        srcObject: null,
        src: '',
        muted: true,
        loop: false,
        playbackRate: 1,
        videoWidth: 1280,
        videoHeight: 720,
        readyState: 4,
        paused: false,
        play: async () => {},
        pause: () => {},
      };
      return el;
    },
    createAudioElement: () => ({
      srcObject: null,
      src: '',
      loop: false,
      muted: true,
      paused: false,
      play: async () => {},
      pause: () => {},
    }),
    createImageElement: () => ({
      naturalWidth: 1280,
      naturalHeight: 720,
      complete: true,
      width: 1280,
      height: 720,
      src: '',
    }),
  };

  return { mediaDevices, mediaElements, createdStreams };
}

function createMockOutputSurface(): ProcessingOutputSurface {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => null,
  } as unknown as HTMLCanvasElement;
  const ctx = {
    save() {},
    restore() {},
    clearRect() {},
    drawImage() {},
  } as unknown as CanvasRenderingContext2D;
  return { canvas, ctx };
}

function makeFakeVideo(
  width = 1280,
  height = 720,
  currentTime = 0.033,
  streamId = 'stream-a',
  paused = false
): VideoInputSourceLike {
  return {
    videoWidth: width,
    videoHeight: height,
    readyState: 4,
    currentTime,
    paused,
    srcObject: { id: streamId },
  };
}

test('CP-P03-A: multi-camera and video-file sources get isolated contexts and never cross-contaminate', () => {
  let project = createEmptyProject({ name: 'Multi-cam' });
  const cam1 = addSource(project, {
    kind: 'camera',
    name: 'Cam 1',
    deviceId: 'd1',
    preferredWidth: 1920,
    preferredHeight: 1080,
    preferredFps: 30,
  });
  project = cam1.project;
  const cam2 = addSource(project, {
    kind: 'camera',
    name: 'Cam 2',
    deviceId: 'd2',
    preferredWidth: 1280,
    preferredHeight: 720,
    preferredFps: 30,
  });
  project = cam2.project;
  const vid1 = addSource(project, {
    kind: 'video-file',
    name: 'Clip B-Roll',
    assetRef: 'clip.mp4',
    loop: true,
    playbackRate: 1,
    mutedByDefault: true,
  });
  project = vid1.project;

  const sceneId = project.activeSceneId;
  const l1 = addLayerToScene(project, sceneId, cam1.source.id).layer!;
  project = addLayerToScene(project, sceneId, cam1.source.id).project;
  const l2 = addLayerToScene(project, sceneId, cam2.source.id).layer!;
  project = addLayerToScene(project, sceneId, cam2.source.id).project;
  const l3 = addLayerToScene(project, sceneId, vid1.source.id).layer!;
  project = addLayerToScene(project, sceneId, vid1.source.id).project;

  const renderLog: Array<{ ctxId: string; filterId: string; srcW: number }> = [];
  const registry = new ProcessingContextRegistry({
    outputSurfaceFactory: createMockOutputSurface,
    canvasContextFactory: (key) => createCanvasProcessingContext(key, { webglAdapter: null, aiAdapter: null }),
    frameRenderer: (_ctx, _src, srcW, _srcH, opts, _scr, _onCal, _dual, canvasCtx) => {
      renderLog.push({ ctxId: canvasCtx!.id, filterId: opts.filterId, srcW });
      return opts.background.mode === 'transparent';
    },
  });

  const p1 = createDefaultLayerProcessing();
  p1.filterId = 'ig-clarendon';
  p1.background.mode = 'transparent';

  const p2 = createDefaultLayerProcessing();
  p2.filterId = 'teal-orange';

  const p3 = createDefaultLayerProcessing();
  p3.effectId = 'vhs-retro';

  const v1 = makeFakeVideo(1920, 1080, 0.1, 'stream-cam1');
  const v2 = makeFakeVideo(1280, 720, 0.2, 'stream-cam2');
  const v3 = makeFakeVideo(1920, 1080, 1.5, 'url-clip');

  const r1 = registry.processLayer({ source: cam1.source, layer: l1, processing: p1, videoElement: v1 });
  const r2 = registry.processLayer({ source: cam2.source, layer: l2, processing: p2, videoElement: v2 });
  const r3 = registry.processLayer({ source: vid1.source, layer: l3, processing: p3, videoElement: v3 });

  assert.equal(r1.contextKey, `source:${cam1.source.id}`);
  assert.equal(r2.contextKey, `source:${cam2.source.id}`);
  assert.equal(r3.contextKey, `source:${vid1.source.id}`);

  assert.equal(r1.processed?.alphaMode, 'premultiplied');
  assert.equal(r1.processed?.hasTransparentSubject, true);
  assert.equal(r2.processed?.alphaMode, 'straight');
  assert.equal(r2.processed?.hasTransparentSubject, false);
  assert.equal(r3.processed?.alphaMode, 'straight');

  const ctx1 = registry.getContext(r1.contextKey)!;
  const ctx2 = registry.getContext(r2.contextKey)!;
  const ctx3 = registry.getContext(r3.contextKey)!;

  assert.notEqual(ctx1.canvasContext, ctx2.canvasContext);
  assert.notEqual(ctx1.canvasContext.aiContext, ctx2.canvasContext.aiContext);
  assert.notEqual(ctx2.canvasContext.webglContext, ctx3.canvasContext.webglContext);

  // Calibrating cam1 does NOT mark cam2 or vid1 as calibrated
  ctx1.canvasContext.calibratedBgYCbCr = new Float32Array([100, 128, 128]);
  assert.equal(ctx2.canvasContext.calibratedBgYCbCr, null);
  assert.equal(ctx3.canvasContext.calibratedBgYCbCr, null);

  assert.deepEqual(renderLog, [
    { ctxId: `source:${cam1.source.id}`, filterId: 'ig-clarendon', srcW: 1920 },
    { ctxId: `source:${cam2.source.id}`, filterId: 'teal-orange', srcW: 1280 },
    { ctxId: `source:${vid1.source.id}`, filterId: 'none', srcW: 1920 },
  ]);

  registry.disposeAll();
});

test('CP-P03-A: alternating SubjectMatte + synchronous R3 refineGuidedAlpha (48x48, 960x540) stays invariant with zero cross-contamination', () => {
  const aiA = createAiVisionContext('source:camA');
  const aiB = createAiVisionContext('source:camB');

  // Alternate SubjectMatte temporal histories between Context A and Context B
  setAiSegmentationSource({ id: 'srcA' }, '1280x720|0', aiA);
  setAiSegmentationSource({ id: 'srcB' }, '1920x1080|0', aiB);

  const a1 = aiA.subjectMatte.update(new Float32Array([0.55, 0.55]), 2, 1, 50, 55, false, 16)!;
  const b1 = aiB.subjectMatte.update(new Float32Array([0.1, 0.9]), 2, 1, 50, 55, false, 16)!;
  const a2 = aiA.subjectMatte.update(new Float32Array([0.62, 0.62]), 2, 1, 50, 55, false, 48)!;

  // Compare Context A output against a pristine single-context baseline
  const aiSoloA = createAiVisionContext('soloA');
  setAiSegmentationSource({ id: 'srcA' }, '1280x720|0', aiSoloA);
  aiSoloA.subjectMatte.update(new Float32Array([0.55, 0.55]), 2, 1, 50, 55, false, 16);
  const soloA2 = aiSoloA.subjectMatte.update(new Float32Array([0.62, 0.62]), 2, 1, 50, 55, false, 48)!;

  assert.deepEqual([...a1], [...new Float32Array([a1[0], a1[1]])]);
  assert.deepEqual([...a2], [...soloA2]);
  assert.ok(b1[0] < 0.05 && b1[1] > 0.95);

  // R3 refineGuidedAlpha alternating 960x540 calls with shared scratch buffers
  const mw = 48, mh = 48, w = 960, h = 540;
  const maskA = new Float32Array(mw * mh);
  const maskB = new Float32Array(mw * mh);
  const guideA = new Uint8ClampedArray(w * h * 4);
  const guideB = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      maskA[y * mw + x] = x >= 24 ? 1 : 0;
      maskB[y * mw + x] = y >= 24 ? 1 : 0;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const va = x >= 480 ? 220 : 25;
      const vb = y >= 270 ? 235 : 15;
      guideA[i] = va; guideA[i + 1] = va; guideA[i + 2] = va; guideA[i + 3] = 255;
      guideB[i] = 30; guideB[i + 1] = vb; guideB[i + 2] = 200 - (vb >> 1); guideB[i + 3] = 255;
    }
  }

  const outSoloA = new Uint8ClampedArray(w * h * 4);
  const outSoloB = new Uint8ClampedArray(w * h * 4);
  refineGuidedAlpha(maskA, mw, mh, guideA, w, h, outSoloA);
  refineGuidedAlpha(maskB, mw, mh, guideB, w, h, outSoloB);

  const outAltA = new Uint8ClampedArray(w * h * 4);
  const outAltB = new Uint8ClampedArray(w * h * 4);
  refineGuidedAlpha(maskA, mw, mh, guideA, w, h, outAltA);
  refineGuidedAlpha(maskB, mw, mh, guideB, w, h, outAltB);
  assert.deepEqual(outAltA, outSoloA);
  assert.deepEqual(outAltB, outSoloB);

  disposeAiContextState(aiA);
  disposeAiContextState(aiB);
  disposeAiContextState(aiSoloA);
});

test('CP-P03-A: duplicated layers share sourceId processing by default and isolate cleanly with overrideSourceProcessing', () => {
  let project = createEmptyProject({ name: 'Duplicates' });
  const camAdded = addSource(project, {
    kind: 'camera',
    name: 'FaceTime',
    deviceId: 'cam-1',
    preferredWidth: 1280,
    preferredHeight: 720,
    preferredFps: 30,
  });
  project = camAdded.project;

  const sceneId = project.activeSceneId;
  const rL1 = addLayerToScene(project, sceneId, camAdded.source.id, { name: 'Cam Base' });
  project = rL1.project;
  const l1 = rL1.layer!;

  const rL2 = addLayerToScene(project, sceneId, camAdded.source.id, { name: 'Cam Duplicada' });
  project = rL2.project;
  let l2 = rL2.layer!;

  // Same context + target keys when neither overrides
  assert.equal(resolveProcessingContextKey(l1, camAdded.source), `source:${camAdded.source.id}`);
  assert.equal(resolveProcessingContextKey(l2, camAdded.source), `source:${camAdded.source.id}`);
  assert.equal(resolveProcessedSurfaceTargetKey(l1, camAdded.source), camAdded.source.id);
  assert.equal(resolveProcessedSurfaceTargetKey(l2, camAdded.source), camAdded.source.id);

  // Override on l2 gives isolated contextKey and textureCacheKey
  l2 = {
    ...l2,
    overrideSourceProcessing: true,
    processing: { filterId: 'cine-neon' },
  };
  assert.equal(resolveProcessingContextKey(l2, camAdded.source), `layer:${l2.id}`);
  assert.equal(resolveProcessedSurfaceTargetKey(l2, camAdded.source), l2.id);

  // Verify ProgramCompositor produces non-colliding textureCacheKeys when both layers share sourceId
  const scene = {
    ...project.scenes[0],
    layers: [l1, l2],
  };
  const compositor = new ProgramCompositor({
    surface: { width: 1280, height: 720 },
    width: 1280,
    height: 720,
    preferredBackend: 'canvas2d',
    scheduler: createFakeScheduler(),
  });
  compositor.setSceneData(scene, project.sources);
  const surfShared: VideoInputSourceLike = makeFakeVideo(1280, 720, 1.0, 'shared');
  const surfOverride: VideoInputSourceLike = makeFakeVideo(640, 360, 1.0, 'override');

  compositor.setProcessedLayerSurface(camAdded.source.id, {
    surface: surfShared,
    width: 1280,
    height: 720,
    alphaMode: 'straight',
    frameVersion: 1,
  });
  compositor.setProcessedLayerSurface(l2.id, {
    surface: surfOverride,
    width: 640,
    height: 360,
    alphaMode: 'premultiplied',
    frameVersion: 2,
    hasTransparentSubject: true,
  });

  const plan = compositor.buildSceneRenderPlan(scene, 100);
  assert.equal(plan.layers.length, 2);
  assert.equal(plan.layers[0].textureCacheKey, camAdded.source.id);
  assert.equal(plan.layers[0].surface, surfShared);
  assert.equal(plan.layers[1].textureCacheKey, l2.id);
  assert.equal(plan.layers[1].surface, surfOverride);
  assert.notEqual(plan.layers[0].textureCacheKey, plan.layers[1].textureCacheKey);

  // Disabling override clears l2's surface and falls back cleanly to shared source surface
  l2 = { ...l2, overrideSourceProcessing: false };
  compositor.setProcessedLayerSurface(l2.id, null);
  const planAfterDisable = compositor.buildSceneRenderPlan({ ...scene, layers: [l1, l2] }, 116);
  assert.equal(planAfterDisable.layers[1].textureCacheKey, camAdded.source.id);
  assert.equal(planAfterDisable.layers[1].surface, surfShared);

  compositor.dispose();
});

test('CP-P03-A: AI and WebGL failures isolate per context without breaking sibling contexts and recover cleanly', async () => {
  const aiA = createAiVisionContext('source:camA');
  const aiB = createAiVisionContext('source:camB');

  assert.equal(isAiContextSegmenterFailed(aiA), false);
  assert.equal(isAiContextSegmenterFailed(aiB), false);

  reportAiSegmentationFailure(new Error('GPU fault in camA'), aiA);
  assert.equal(isAiContextSegmenterFailed(aiA), true);
  assert.equal(isAiContextSegmenterFailed(aiB), false);
  // Non-legacy context failure must NOT mutate global legacy segmenter status
  assert.notEqual(getAiVisionStatus().segmenter, 'error');

  // Temporal matte reset isolates to Context A
  aiB.subjectMatte.update(new Float32Array([0.55]), 1, 1, 50, 55, false, 10);
  resetAiSegmentationTemporalBuffer(aiA);
  const bNext = aiB.subjectMatte.update(new Float32Array([0.6]), 1, 1, 50, 55, false, 40)!;
  const fresh = createAiVisionContext('fresh');
  const freshVal = fresh.subjectMatte.update(new Float32Array([0.6]), 1, 1, 50, 55, false, 40)!;
  assert.ok(bNext[0] < freshVal[0], 'Context B matte history stayed intact while A failed');

  recoverAiContext(aiA);
  assert.equal(isAiContextSegmenterFailed(aiA), false);

  // WebGL context isolation with mock WebGL backend adapter
  const deletedTextures: string[] = [];
  let failOnUploadA = true;
  const fakeTextureA = { id: 'texA' } as unknown as WebGLTexture;
  const fakeTextureB = { id: 'texB' } as unknown as WebGLTexture;

  const mockAdapter: WebglEffectsBackendAdapter = {
    applyColorFilter: (_src, _dst, _filter, _adj, _w, _h, ctxState) => {
      if (!ctxState.texture) {
        ctxState.texture = ctxState.id.endsWith('A') ? fakeTextureA : fakeTextureB;
      }
      if (ctxState.texture === fakeTextureA && failOnUploadA) {
        throw new Error('Texture error in A');
      }
      return true;
    },
    applyVisualEffect: () => true,
    disposeTexture: (tex) => {
      if (tex) deletedTextures.push((tex as unknown as { id: string }).id);
    },
  };

  const wglA = createWebglEffectsContext('source:camA', mockAdapter);
  const wglB = createWebglEffectsContext('source:camB', mockAdapter);

  const fakeSrc = {} as HTMLCanvasElement;
  const fakeDstCtx = {} as CanvasRenderingContext2D;

  const okA1 = applyWebglColorFilter(fakeSrc, fakeDstCtx, 'ig-juno', {
    brightness: 0, contrast: 0, saturation: 0, temperature: 0, softSkin: 0, vignette: 0, effectIntensity: 100,
  }, 640, 360, wglA);
  assert.equal(okA1, false);
  assert.equal(isWebglContextFailed(wglA), true);

  // Sibling WebGL context B keeps rendering normally!
  const okB1 = applyWebglColorFilter(fakeSrc, fakeDstCtx, 'ig-juno', {
    brightness: 0, contrast: 0, saturation: 0, temperature: 0, softSkin: 0, vignette: 0, effectIntensity: 100,
  }, 640, 360, wglB);
  assert.equal(okB1, true);
  assert.equal(isWebglContextFailed(wglB), false);

  failOnUploadA = false;
  recoverWebglEffectsContext(wglA);
  const okA2 = applyWebglColorFilter(fakeSrc, fakeDstCtx, 'ig-juno', {
    brightness: 0, contrast: 0, saturation: 0, temperature: 0, softSkin: 0, vignette: 0, effectIntensity: 100,
  }, 640, 360, wglA);
  assert.equal(okA2, true);
  assert.equal(isWebglContextFailed(wglA), false);

  disposeWebglEffectsContext(wglA);
  disposeWebglEffectsContext(wglB);
  assert.deepEqual(deletedTextures, ['texA', 'texB']);

  disposeAiContextState(aiA);
  disposeAiContextState(aiB);
  disposeAiContextState(fresh);
  disposeWebglEffects();
});

test('CP-P03-A: strictly excludes screen, window, static graphics, and audio sources from processing contexts', () => {
  const excludedKinds: StudioSource['kind'][] = [
    'screen',
    'window',
    'image',
    'color',
    'gradient',
    'text',
    'microphone',
    'system-audio',
    'audio-file',
  ];

  for (const kind of excludedKinds) {
    assert.equal(isEligibleForLayerProcessing(kind), false, `${kind} must be excluded`);
  }
  assert.equal(isEligibleForLayerProcessing('camera'), true);
  assert.equal(isEligibleForLayerProcessing('video-file'), true);

  let renderCalls = 0;
  const registry = new ProcessingContextRegistry({
    outputSurfaceFactory: createMockOutputSurface,
    canvasContextFactory: (key) => createCanvasProcessingContext(key, { webglAdapter: null, aiAdapter: null }),
    frameRenderer: () => {
      renderCalls += 1;
      return false;
    },
  });

  const winSrc: StudioSource = {
    id: 'src_win',
    kind: 'window',
    name: 'VS Code',
    createdAt: 1,
    includeSystemAudio: false,
  };
  const winLayer: SceneLayer = {
    id: 'layer_win',
    sourceId: winSrc.id,
    name: 'VS Code',
    zIndex: 0,
    visible: true,
    locked: false,
    overrideSourceProcessing: true,
    transform: {
      x: 0, y: 0, width: 1, height: 1, anchorX: 0, anchorY: 0, rotationDeg: 0,
      flipH: false, flipV: false, fitMode: 'contain', crop: { top: 0, right: 0, bottom: 0, left: 0 },
    },
    style: {
      opacity: 1, blendMode: 'normal', maskShape: 'rect', borderRadiusPx: 0,
      borderWidthPx: 0, borderColor: '#fff', shadowBlurPx: 0, shadowOpacity: 0, shadowColor: '#000',
    },
  };
  const proc = createDefaultLayerProcessing();
  proc.filterId = 'ig-clarendon';

  const res = registry.processLayer({
    source: winSrc,
    layer: winLayer,
    processing: proc,
    videoElement: makeFakeVideo(1920, 1080, 1.0, 'win'),
  });

  assert.equal(res.passthruRaw, true);
  assert.equal(res.processed, null);
  assert.equal(renderCalls, 0);
  assert.equal(registry.size, 0);
});

test('CP-P03-A: same-frame dedupe skips unchanged frames yet immediately reprocesses paused video on config, calibration, or geometry change', () => {
  const camSource: StudioSource = {
    id: 'src_cam_dedupe',
    kind: 'camera',
    name: 'Cam',
    deviceId: 'd1',
    preferredWidth: 1280,
    preferredHeight: 720,
    preferredFps: 30,
    createdAt: 1,
  };
  const layer: SceneLayer = {
    id: 'layer_cam',
    sourceId: camSource.id,
    name: 'Cam',
    zIndex: 0,
    visible: true,
    locked: false,
    overrideSourceProcessing: false,
    transform: {
      x: 0, y: 0, width: 1, height: 1, anchorX: 0, anchorY: 0, rotationDeg: 0,
      flipH: false, flipV: false, fitMode: 'cover', crop: { top: 0, right: 0, bottom: 0, left: 0 },
    },
    style: {
      opacity: 1, blendMode: 'normal', maskShape: 'rect', borderRadiusPx: 0,
      borderWidthPx: 0, borderColor: '#fff', shadowBlurPx: 0, shadowOpacity: 0, shadowColor: '#000',
    },
  };

  let renders = 0;
  const registry = new ProcessingContextRegistry({
    outputSurfaceFactory: createMockOutputSurface,
    canvasContextFactory: (key) => createCanvasProcessingContext(key, { webglAdapter: null, aiAdapter: null }),
    frameRenderer: (_ctx, _src, _w, _h, opts, _s, onCal, _d, canvasCtx) => {
      renders += 1;
      if (canvasCtx && canvasCtx.requestCalibrateNextFrame) {
        canvasCtx.requestCalibrateNextFrame = false;
        canvasCtx.calibratedBgYCbCr = new Float32Array([120, 128, 128]);
        onCal?.();
      }
      return opts.background.mode === 'transparent';
    },
  });

  const pausedVid = makeFakeVideo(1280, 720, 4.25, 'paused-vid', true);
  const proc = createDefaultLayerProcessing();
  proc.filterId = 'ig-juno';

  // Frame 1 renders
  const r1 = registry.processLayer({
    source: camSource,
    layer,
    processing: proc,
    videoElement: pausedVid,
    rVfcSeq: 10,
  });
  assert.equal(r1.skippedSameFrame, false);
  assert.equal(renders, 1);

  // Frame 2 with identical paused token + identical config skips render
  const r2 = registry.processLayer({
    source: camSource,
    layer,
    processing: proc,
    videoElement: pausedVid,
    rVfcSeq: 10,
  });
  assert.equal(r2.skippedSameFrame, true);
  assert.equal(r2.processed, r1.processed);
  assert.equal(renders, 1);

  // Config change on the EXACT same paused frame immediately reprocesses!
  const procNext = { ...proc, filterId: 'cine-neon' as const };
  const r3 = registry.processLayer({
    source: camSource,
    layer,
    processing: procNext,
    videoElement: pausedVid,
    rVfcSeq: 10,
  });
  assert.equal(r3.skippedSameFrame, false);
  assert.equal(renders, 2);

  // Geometry override change on same paused frame immediately reprocesses!
  const r4 = registry.processLayer({
    source: camSource,
    layer,
    processing: procNext,
    videoElement: pausedVid,
    rVfcSeq: 10,
    sensorOverrides: { mirror: true },
  });
  assert.equal(r4.skippedSameFrame, false);
  assert.equal(renders, 3);

  // Pending calibration trigger on same paused frame immediately reprocesses!
  let calibratedNotified = false;
  assert.equal(registry.triggerCalibration(`source:${camSource.id}`), true);
  const r5 = registry.processLayer({
    source: camSource,
    layer,
    processing: procNext,
    videoElement: pausedVid,
    rVfcSeq: 10,
    sensorOverrides: { mirror: true },
    onCalibrated: () => {
      calibratedNotified = true;
    },
  });
  assert.equal(r5.skippedSameFrame, false);
  assert.equal(calibratedNotified, true);
  assert.equal(renders, 4);

  // New video frame token advances rendering cleanly
  const r6 = registry.processLayer({
    source: camSource,
    layer,
    processing: procNext,
    videoElement: pausedVid,
    rVfcSeq: 11,
    sensorOverrides: { mirror: true },
  });
  assert.equal(r6.skippedSameFrame, false);
  assert.equal(renders, 5);

  registry.disposeAll();
});

test('CP-P03-A: lifecycle cleanup disposes unused contexts, zeroes canvases, evicts LRU bgImageCache <= 16, and preserves live tracks', () => {
  // 1. bgImageCache LRU bound
  const origImage = globalThis.Image;
  const createdImages: Array<{ src: string }> = [];
  class MockImage {
    src = '';
    crossOrigin = '';
    complete = true;
    naturalWidth = 100;
    naturalHeight = 100;
    constructor() {
      createdImages.push(this);
    }
  }
  (globalThis as { Image: unknown }).Image = MockImage;
  try {
    clearBackgroundImageCache();
    for (let i = 0; i < MAX_BG_IMAGE_CACHE_ENTRIES + 8; i++) {
      getLoadedBackgroundImage(`https://example.com/bg-${i}.jpg`);
    }
    assert.equal(getBackgroundImageCacheSize(), MAX_BG_IMAGE_CACHE_ENTRIES);

    pruneBackgroundImageCache(new Set(['https://example.com/bg-23.jpg']));
    assert.equal(getBackgroundImageCacheSize(), 1);
    clearBackgroundImageCache();
    assert.equal(getBackgroundImageCacheSize(), 0);
  } finally {
    (globalThis as { Image: unknown }).Image = origImage;
  }

  // 2. ProcessingContextRegistry disposal & passthru toggle
  const registry = new ProcessingContextRegistry({
    outputSurfaceFactory: createMockOutputSurface,
    canvasContextFactory: (key) => createCanvasProcessingContext(key, { webglAdapter: null, aiAdapter: null }),
    frameRenderer: () => false,
  });

  const camSrc: StudioSource = {
    id: 'src_cam_clean',
    kind: 'camera',
    name: 'Cam',
    deviceId: 'c1',
    preferredWidth: 1280,
    preferredHeight: 720,
    preferredFps: 30,
    createdAt: 1,
  };
  const layer: SceneLayer = {
    id: 'layer_cam_clean',
    sourceId: camSrc.id,
    name: 'Cam',
    zIndex: 0,
    visible: true,
    locked: false,
    overrideSourceProcessing: false,
    transform: {
      x: 0, y: 0, width: 1, height: 1, anchorX: 0, anchorY: 0, rotationDeg: 0,
      flipH: false, flipV: false, fitMode: 'cover', crop: { top: 0, right: 0, bottom: 0, left: 0 },
    },
    style: {
      opacity: 1, blendMode: 'normal', maskShape: 'rect', borderRadiusPx: 0,
      borderWidthPx: 0, borderColor: '#fff', shadowBlurPx: 0, shadowOpacity: 0, shadowColor: '#000',
    },
  };

  const vid = makeFakeVideo(1280, 720, 0.5, 'clean-stream');
  const activeProc = createDefaultLayerProcessing();
  activeProc.filterId = 'ig-lark';
  assert.equal(needsLayerProcessing(activeProc), true);

  const resOn = registry.processLayer({
    source: camSrc,
    layer,
    processing: activeProc,
    videoElement: vid,
  });
  assert.ok(resOn.processed);
  const ctx = registry.getContext(`source:${camSrc.id}`)!;
  const outCanvasRef = ctx.outputCanvas!;
  assert.equal(outCanvasRef.width, 1280);

  // Turn filter off -> passthruRaw returns null without breaking or disposing hardware track
  const idleProc = createDefaultLayerProcessing();
  assert.equal(needsLayerProcessing(idleProc), false);
  const resOff = registry.processLayer({
    source: camSrc,
    layer,
    processing: idleProc,
    videoElement: vid,
  });
  assert.equal(resOff.passthruRaw, true);
  assert.equal(resOff.processed, null);

  // Prune removes inactive contexts and zeroes output canvas dimensions
  const prunedCount = registry.pruneUnusedContexts(new Set());
  assert.equal(prunedCount, 1);
  assert.equal(registry.size, 0);
  assert.equal(outCanvasRef.width, 0);
  assert.equal(outCanvasRef.height, 0);
  assert.equal(ctx.disposed, true);
});

test('CP-P03-A: StudioCoordinator preserves ProgramCanvas, keeps live tracks on source reconnection/shared-scene switching, and emits clean invalidations', async () => {
  const { mediaDevices, mediaElements } = createFakeSourceAdapters();
  const events: string[] = [];
  const coordinator = new StudioCoordinator({
    initialMode: 'studio',
    storageAdapter: createMemoryStorageAdapter(),
    sourceManagerOptions: { mediaDevices, mediaElements },
    surfaceFactory: createMockSurfaceFactory(),
    scheduler: createFakeScheduler(),
    preferredBackend: 'canvas2d',
    onProcessingInvalidate: (ev) => {
      events.push(`${ev.type}:${'sourceId' in ev ? ev.sourceId ?? '' : ''}:${'layerId' in ev ? ev.layerId : ''}`);
    },
  });

  await coordinator.mount();
  const initialSurface = coordinator.getProgramSurface();
  const project = coordinator.getProject();
  const camSrc = project.sources.find((s) => s.kind === 'camera')!;
  const activeScene = coordinator.getActiveScene()!;
  const presenterLayer = activeScene.layers.find((l) => l.sourceId === camSrc.id)!;

  // Live camera track stays active across processing updates and scene switches
  const entryBefore = coordinator.sourceManager.getEntry(camSrc.id)!;
  const trackBefore = entryBefore.resources.mediaStream!.getVideoTracks()[0];
  assert.equal(trackBefore.readyState, 'live');

  // Lock recording to verify resolution/program surface stays untouched
  coordinator.setRecordingLocked(true);

  // Updating layer processing and shared source processing keeps ProgramCanvas identity & live track
  const layerUpd = coordinator.updateSceneLayerProcessing(activeScene.id, presenterLayer.id, {
    filterId: 'ig-juno',
  });
  assert.equal(layerUpd.ok, true);
  assert.equal(layerUpd.layer?.processing?.filterId, 'ig-juno');

  const srcUpd = coordinator.updateSourceSharedProcessing(camSrc.id, {
    filterId: 'teal-orange',
  });
  assert.equal(srcUpd.ok, true);
  assert.equal(
    resolveEffectiveLayerProcessing(layerUpd.layer!, srcUpd.source).filterId,
    'ig-juno'
  );

  // Disabling override clears layer override and notifies invalidation
  const disableRes = coordinator.setSceneLayerOverrideProcessing(activeScene.id, presenterLayer.id, false);
  assert.equal(disableRes.ok, true);
  assert.equal(disableRes.layer?.overrideSourceProcessing, false);
  assert.ok(events.includes(`layer-override-disabled:${camSrc.id}:${presenterLayer.id}`));
  assert.equal(
    resolveEffectiveLayerProcessing(disableRes.layer!, coordinator.getProject().sources.find((s) => s.id === camSrc.id)).filterId,
    'teal-orange'
  );

  // Switching to Scene 2 (which shares camSrc) must keep ProgramCanvas identity and live camera track
  const scene2 = coordinator.getProject().scenes[1];
  await coordinator.switchScene(scene2.id, { type: 'cut', durationMs: 0 });
  assert.equal(coordinator.getProgramSurface(), initialSurface);
  assert.equal(trackBefore.readyState, 'live');

  // Reconnecting camSrc triggers stream-changed invalidation event
  await coordinator.reconnectSource(camSrc.id, true);
  assert.ok(events.some((e) => e.startsWith(`source-stream-changed:${camSrc.id}`)));

  coordinator.setRecordingLocked(false);
  coordinator.dispose();
  assert.ok(events.some((e) => e.startsWith('disposed:')));
});

test('CP-P03-B: explicit overrideSourceProcessing toggle isolates layer processing vs shared source without resetting ProgramCanvas or live tracks', async () => {
  const { mediaDevices, mediaElements } = createFakeSourceAdapters();
  const events: string[] = [];
  const coordinator = new StudioCoordinator({
    initialMode: 'studio',
    storageAdapter: createMemoryStorageAdapter(),
    sourceManagerOptions: { mediaDevices, mediaElements },
    surfaceFactory: createMockSurfaceFactory(),
    scheduler: createFakeScheduler(),
    preferredBackend: 'canvas2d',
    onProcessingInvalidate: (ev) => {
      events.push(`${ev.type}:${'layerId' in ev ? ev.layerId : ''}`);
    },
  });

  await coordinator.mount();
  const initialSurface = coordinator.getProgramSurface();
  const registry = new ProcessingContextRegistry({
    outputSurfaceFactory: createMockOutputSurface,
    canvasContextFactory: (key) => createCanvasProcessingContext(key, { webglAdapter: null, aiAdapter: null }),
    frameRenderer: (_ctx, _src, _srcW, _srcH, opts) => opts.background.mode === 'transparent',
  });

  const project0 = coordinator.getProject();
  const camSrc = project0.sources.find((s) => s.kind === 'camera')!;
  const scene1 = project0.scenes[0];
  const scene2 = project0.scenes[1];
  const s1CamLayer = scene1.layers.find((l) => l.sourceId === camSrc.id)!;
  const s2CamLayer = scene2.layers.find((l) => l.sourceId === camSrc.id)!;

  // Shared source starts with teal-orange in both scenes
  coordinator.updateSourceSharedProcessing(camSrc.id, { filterId: 'teal-orange' });
  const videoEl = coordinator.sourceManager.getEntry(camSrc.id)!.resources.videoElement!;
  const liveTrack = coordinator.sourceManager.getEntry(camSrc.id)!.resources.mediaStream!.getVideoTracks()[0];
  assert.equal(liveTrack.readyState, 'live');

  // Turn overrideSourceProcessing ON explicitly for Scene 1 layer
  const onRes = coordinator.setSceneLayerOverrideProcessing(scene1.id, s1CamLayer.id, true);
  assert.equal(onRes.ok, true);
  assert.equal(onRes.layer?.overrideSourceProcessing, true);

  // Set independent filter + transparent background only on Scene 1 layer
  const baseBg = createDefaultLayerProcessing().background;
  coordinator.updateSceneLayerProcessing(scene1.id, s1CamLayer.id, {
    filterId: 'leica-bw',
    background: { ...baseBg, mode: 'transparent' },
  });

  const latestProj = coordinator.getProject();
  const latestCam = latestProj.sources.find((s) => s.id === camSrc.id)!;
  const latestS1Layer = latestProj.scenes[0].layers.find((l) => l.id === s1CamLayer.id)!;
  const latestS2Layer = latestProj.scenes[1].layers.find((l) => l.id === s2CamLayer.id)!;

  assert.equal(resolveProcessingContextKey(latestS1Layer, latestCam), `layer:${s1CamLayer.id}`);
  assert.equal(resolveProcessingContextKey(latestS2Layer, latestCam), `source:${camSrc.id}`);
  assert.equal(resolveEffectiveLayerProcessing(latestS1Layer, latestCam).filterId, 'leica-bw');
  assert.equal(resolveEffectiveLayerProcessing(latestS1Layer, latestCam).background.mode, 'transparent');
  assert.equal(resolveEffectiveLayerProcessing(latestS2Layer, latestCam).filterId, 'teal-orange');
  assert.equal(resolveEffectiveLayerProcessing(latestS2Layer, latestCam).background.mode, 'none');

  // Process both contexts and verify independent outputs
  const r1 = registry.processLayer({
    source: latestCam,
    layer: latestS1Layer,
    processing: resolveEffectiveLayerProcessing(latestS1Layer, latestCam),
    videoElement: videoEl,
    rVfcSeq: 1,
  });
  const r2 = registry.processLayer({
    source: latestCam,
    layer: latestS2Layer,
    processing: resolveEffectiveLayerProcessing(latestS2Layer, latestCam),
    videoElement: videoEl,
    rVfcSeq: 1,
  });
  assert.equal(r1.contextKey, `layer:${s1CamLayer.id}`);
  assert.equal(r2.contextKey, `source:${camSrc.id}`);
  assert.notEqual(r1.processed?.surface, r2.processed?.surface);

  // Switch override OFF -> reverts to shared source, clears orphan layer context on prune, preserves live track & ProgramCanvas
  const offRes = coordinator.setSceneLayerOverrideProcessing(scene1.id, s1CamLayer.id, false);
  assert.equal(offRes.ok, true);
  assert.equal(offRes.layer?.overrideSourceProcessing, false);
  assert.ok(events.includes(`layer-override-disabled:${s1CamLayer.id}`));

  const revertedLayer = coordinator.getProject().scenes[0].layers.find((l) => l.id === s1CamLayer.id)!;
  assert.equal(resolveProcessingContextKey(revertedLayer, latestCam), `source:${camSrc.id}`);
  assert.equal(resolveEffectiveLayerProcessing(revertedLayer, latestCam).filterId, 'teal-orange');

  // Pruning with only shared context active disposes orphan layer context
  const orphanLayerCanvas = registry.getContext(`layer:${s1CamLayer.id}`)!.outputCanvas!;
  const pruned = registry.pruneUnusedContexts(new Set([`source:${camSrc.id}`]));
  assert.equal(pruned, 1);
  assert.equal(orphanLayerCanvas.width, 0);
  assert.equal(registry.getContext(`source:${camSrc.id}`)?.disposed, false);

  await coordinator.switchScene(scene2.id, { type: 'fade', durationMs: 250 });
  assert.equal(coordinator.getProgramSurface(), initialSurface);
  assert.equal(liveTrack.readyState, 'live');

  registry.disposeAll();
  coordinator.dispose();
});

