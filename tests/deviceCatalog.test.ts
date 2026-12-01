import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DeviceRefreshSequencer,
  normalizeDeviceCatalog,
  resolveCameraSensorRotation,
  resolveEffectiveStudioCameraState,
  resolveStudioCameraTarget,
} from '../src/engine/deviceCatalog';
import type { MediaDeviceDescriptor, SourceRuntimeEntry } from '../src/engine/sourceManager';
import type { CameraSourceDefinition, SceneLayer, StudioScene, StudioSource } from '../src/types/studio';

function makeLayer(id: string, sourceId: string, zIndex: number): SceneLayer {
  return {
    id,
    sourceId,
    name: id,
    visible: true,
    locked: false,
    overrideSourceProcessing: false,
    zIndex,
    transform: {
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      anchorX: 0,
      anchorY: 0,
      rotationDeg: 0,
      flipH: false,
      flipV: false,
      fitMode: 'cover',
      crop: { top: 0, right: 0, bottom: 0, left: 0 },
    },
    style: {
      opacity: 1,
      blendMode: 'normal',
      maskShape: 'rect',
      borderRadiusPx: 0,
      borderEnabled: false,
      borderWidthPx: 0,
      borderColor: '#ffffff',
      shadowBlurPx: 0,
      shadowOpacity: 0,
      shadowColor: '#000000',
    },
  };
}

test('deviceCatalog [1]: normalizeDeviceCatalog deduplica deviceIds, descarta IDs vacíos y no inventa nombres', () => {
  const raw: MediaDeviceDescriptor[] = [
    { deviceId: '', kind: 'videoinput', label: '' },
    { deviceId: 'facetime-hd', kind: 'videoinput', label: 'FaceTime HD Camera' },
    { deviceId: 'facetime-hd', kind: 'videoinput', label: '' },
    { deviceId: 'iphone-continuity', kind: 'videoinput', label: 'iPhone de Javier (Continuity)' },
    { deviceId: 'usb-cam-no-label', kind: 'videoinput', label: '' },
    { deviceId: 'macbook-mic', kind: 'audioinput', label: 'MacBook Pro Microphone' },
    { deviceId: 'macbook-mic', kind: 'audioinput', label: 'MacBook Pro Microphone' },
  ];

  const catalog = normalizeDeviceCatalog(raw);

  assert.equal(catalog.videoPermissionsPending, true);
  assert.equal(catalog.audioPermissionsPending, false);
  assert.equal(catalog.videoDevices.length, 3);
  assert.deepEqual(
    catalog.videoDevices.map((d) => ({ id: d.deviceId, label: d.label })),
    [
      { id: 'facetime-hd', label: 'FaceTime HD Camera' },
      { id: 'iphone-continuity', label: 'iPhone de Javier (Continuity)' },
      { id: 'usb-cam-no-label', label: 'Cámara 3' },
    ]
  );
  assert.equal(catalog.audioDevices.length, 1);
  assert.equal(catalog.audioDevices[0].label, 'MacBook Pro Microphone');

  const prePerm = normalizeDeviceCatalog([
    { deviceId: '', kind: 'videoinput', label: '' },
    { deviceId: '', kind: 'audioinput', label: '' },
  ]);
  assert.equal(prePerm.videoDevices.length, 0);
  assert.equal(prePerm.audioDevices.length, 0);
  assert.equal(prePerm.videoPermissionsPending, true);
  assert.equal(prePerm.audioPermissionsPending, true);
});

test('deviceCatalog [2]: DeviceRefreshSequencer invalida enumeraciones antiguas fuera de orden', () => {
  const seq = new DeviceRefreshSequencer();
  const t1 = seq.nextToken();
  const t2 = seq.nextToken();

  assert.equal(seq.isLatest(t1), false);
  assert.equal(seq.isLatest(t2), true);

  seq.invalidate();
  assert.equal(seq.isLatest(t2), false);
});

test('deviceCatalog [3]: resolveStudioCameraTarget prioriza capa seleccionada y luego capa de cámara visible superior', () => {
  const camMac: CameraSourceDefinition = {
    id: 'src_cam_mac',
    kind: 'camera',
    name: 'FaceTime HD',
    createdAt: 1,
    deviceId: 'facetime-hd',
    preferredWidth: 1920,
    preferredHeight: 1080,
    preferredFps: 30,
  };
  const camIphone: CameraSourceDefinition = {
    id: 'src_cam_iphone',
    kind: 'camera',
    name: 'iPhone Camera',
    createdAt: 2,
    deviceId: 'iphone-cam',
    preferredWidth: 1920,
    preferredHeight: 1080,
    preferredFps: 30,
  };
  const sources: StudioSource[] = [
    { id: 'src_screen', kind: 'screen', name: 'Pantalla', createdAt: 1, includeSystemAudio: false },
    camMac,
    camIphone,
  ];
  const scene: StudioScene = {
    id: 'scene_1',
    name: 'Escena dual',
    backgroundColor: '#000000',
    audioSourceIds: [],
    createdAt: 1,
    updatedAt: 1,
    transition: { type: 'cut', durationMs: 0 },
    layers: [
      makeLayer('layer_screen', 'src_screen', 0),
      makeLayer('layer_mac', 'src_cam_mac', 1),
      makeLayer('layer_iphone', 'src_cam_iphone', 2),
    ],
  };

  assert.equal(
    resolveStudioCameraTarget({ activeScene: scene, projectSources: sources, selectedLayerId: 'layer_mac' })?.id,
    'src_cam_mac'
  );
  // Si hay una capa de pantalla seleccionada, cae a la capa de cámara visible superior
  assert.equal(
    resolveStudioCameraTarget({ activeScene: scene, projectSources: sources, selectedLayerId: 'layer_screen' })?.id,
    'src_cam_iphone'
  );
});

test('deviceCatalog [4]: resolveEffectiveStudioCameraState refleja hardware real en runtime y errores honestos', () => {
  const target: CameraSourceDefinition = {
    id: 'src_cam_1',
    kind: 'camera',
    name: 'Cámara Principal',
    createdAt: 1,
    deviceId: 'default',
    preferredWidth: 1920,
    preferredHeight: 1080,
    preferredFps: 30,
  };
  const devices: MediaDeviceDescriptor[] = [
    { deviceId: 'facetime-hd', kind: 'videoinput', label: 'FaceTime HD Camera' },
    { deviceId: 'iphone-cam', kind: 'videoinput', label: 'iPhone Camera' },
  ];

  const liveRuntime: SourceRuntimeEntry = {
    source: target,
    state: {
      sourceId: target.id,
      status: 'live',
      intrinsicWidth: 1920,
      intrinsicHeight: 1080,
      activeFps: 30,
      lastUpdatedAt: 1000,
    },
    resources: {
      sourceId: target.id,
      mediaStream: null,
      videoElement: null,
      audioElement: null,
      imageElement: null,
    },
    details: {
      consumerIds: ['studio-coordinator'],
      referenceCount: 1,
      hasVideoTrack: true,
      hasAudioTrack: false,
      trackMuted: false,
      effectiveSettings: { deviceId: 'iphone-cam', width: 1920, height: 1080, frameRate: 30 },
      capabilities: null,
      activeTrackLabel: 'iPhone Camera',
      errorCode: null,
      disconnectionReason: 'none',
      disconnectedAt: null,
      sharedAudioFromSourceId: null,
      sharedVideoFromSourceId: null,
      createdObjectUrl: null,
      hasPendingOperation: false,
    },
  };

  const liveState = resolveEffectiveStudioCameraState({
    targetSource: target,
    runtimeEntry: liveRuntime,
    videoDevices: devices,
  });
  assert.equal(liveState.status, 'live');
  assert.equal(liveState.activeDeviceId, 'iphone-cam');
  assert.equal(liveState.cameraLabel, 'iPhone Camera');
  assert.deepEqual(liveState.sensorSize, { w: 1920, h: 1080 });
  assert.equal(liveState.errorMessage, null);

  const errorRuntime: SourceRuntimeEntry = {
    ...liveRuntime,
    state: {
      sourceId: target.id,
      status: 'error',
      intrinsicWidth: 0,
      intrinsicHeight: 0,
      activeFps: 0,
      lastUpdatedAt: 1001,
      errorMessage: 'La cámara solicitada no está disponible.',
    },
    details: {
      ...liveRuntime.details,
      activeTrackLabel: null,
      errorCode: 'overconstrained',
    },
  };

  const errState = resolveEffectiveStudioCameraState({
    targetSource: { ...target, deviceId: 'iphone-cam', deviceLabelHint: 'iPhone Camera' },
    runtimeEntry: errorRuntime,
    videoDevices: devices,
  });
  assert.equal(errState.status, 'error');
  assert.equal(errState.sensorSize, null, 'Un fallo nunca presenta dimensiones antiguas como señal viva');
  assert.equal(errState.errorMessage, 'La cámara solicitada no está disponible.');
  assert.equal(errState.cameraLabel, 'iPhone Camera');
});


test('El giro manual se aplica solo mientras la señal conserve su orientación de entrada', () => {
  const phone: CameraSourceDefinition = {
    id: 'phone', kind: 'camera', name: 'iPhone', createdAt: 1, deviceId: 'test',
    preferredWidth: 1920, preferredHeight: 1080, preferredFps: 30,
    sensorRotation: 90, sensorRotationInput: 'landscape',
  };
  assert.equal(resolveCameraSensorRotation(phone, 0, 1920, 1080), 90);
  assert.equal(resolveCameraSensorRotation(phone, 0, 1080, 1920), 0);
  delete phone.sensorRotationInput;
  assert.equal(resolveCameraSensorRotation(phone, 0, 1080, 1920), 90);
});
