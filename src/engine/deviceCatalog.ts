import type { MediaDeviceDescriptor, SourceRuntimeEntry } from './sourceManager';
import type { RotationDeg } from '../types/camera';
import type { CameraSourceDefinition, StudioScene, StudioSource } from '../types/studio';

export function isMobileCameraLabel(label?: string): boolean {
  return Boolean(
    label && /\b(?:iphone|android|continuity camera)\b/i.test(label) && !/\bdesk view\b/i.test(label)
  );
}

export function frameOrientation(width = 0, height = 0): CameraSourceDefinition['sensorRotationInput'] {
  if (width <= 0 || height <= 0 || width === height) return undefined;
  return height > width ? 'portrait' : 'landscape';
}

export function resolveCameraSensorRotation(
  camera: CameraSourceDefinition,
  fallback: RotationDeg,
  width?: number,
  height?: number
): RotationDeg {
  const orientation = frameOrientation(width, height);
  return orientation && camera.sensorRotationInput && orientation !== camera.sensorRotationInput
    ? 0
    : camera.sensorRotation ?? fallback;
}

export interface NormalizedDeviceCatalog {
  videoDevices: MediaDeviceDescriptor[];
  audioDevices: MediaDeviceDescriptor[];
  videoPermissionsPending: boolean;
  audioPermissionsPending: boolean;
}

export function formatRealDeviceLabel(
  device: Pick<MediaDeviceDescriptor, 'label'>,
  kind: 'camera' | 'microphone',
  index: number
): string {
  const trimmed = device.label?.trim();
  if (trimmed) return trimmed;
  return kind === 'camera' ? `Cámara ${index + 1}` : `Micrófono ${index + 1}`;
}

function deduplicateAndNormalizeKind(
  rawDevices: ReadonlyArray<MediaDeviceDescriptor>,
  targetKind: 'videoinput' | 'audioinput',
  labelKind: 'camera' | 'microphone'
): { devices: MediaDeviceDescriptor[]; permissionsPending: boolean } {
  const matching = rawDevices.filter((d) => d && d.kind === targetKind);
  let sawEmptyId = false;
  let sawMissingLabel = false;

  const byId = new Map<string, MediaDeviceDescriptor>();
  for (const dev of matching) {
    const id = typeof dev.deviceId === 'string' ? dev.deviceId.trim() : '';
    const label = typeof dev.label === 'string' ? dev.label.trim() : '';
    if (!id) {
      sawEmptyId = true;
      continue;
    }
    if (!label) {
      sawMissingLabel = true;
    }

    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, {
        deviceId: id,
        kind: targetKind,
        label,
        groupId: dev.groupId,
      });
    } else if (!existing.label && label) {
      byId.set(id, {
        ...existing,
        label,
        groupId: existing.groupId || dev.groupId,
      });
    }
  }

  const devices = Array.from(byId.values()).map((dev, idx) => ({
    ...dev,
    label: formatRealDeviceLabel(dev, labelKind, idx),
  }));

  const permissionsPending =
    matching.length > 0 && (devices.length === 0 || sawEmptyId || sawMissingLabel);

  return { devices, permissionsPending };
}

/**
 * Normaliza y deduplica dispositivos reales reportados por `enumerateDevices()`.
 * Nunca inventa nombres de hardware ficticios ni oculta estados previos a permisos.
 */
export function normalizeDeviceCatalog(
  rawDevices: ReadonlyArray<MediaDeviceDescriptor>
): NormalizedDeviceCatalog {
  const video = deduplicateAndNormalizeKind(rawDevices, 'videoinput', 'camera');
  const audio = deduplicateAndNormalizeKind(rawDevices, 'audioinput', 'microphone');

  return {
    videoDevices: video.devices,
    audioDevices: audio.devices,
    videoPermissionsPending: video.permissionsPending,
    audioPermissionsPending: audio.permissionsPending,
  };
}

export class DeviceRefreshSequencer {
  private currentSeq = 0;

  nextToken(): number {
    this.currentSeq += 1;
    return this.currentSeq;
  }

  isLatest(token: number): boolean {
    return token === this.currentSeq;
  }

  invalidate(): void {
    this.currentSeq += 1;
  }
}

export function resolveStudioCameraTarget(params: {
  activeScene: StudioScene | null | undefined;
  projectSources: ReadonlyArray<StudioSource>;
  selectedLayerId?: string | null;
  preferredSourceId?: string | null;
}): CameraSourceDefinition | null {
  const { activeScene, projectSources, selectedLayerId, preferredSourceId } = params;
  const cameraSources = projectSources.filter(
    (s): s is CameraSourceDefinition => s.kind === 'camera'
  );
  if (cameraSources.length === 0) return null;

  if (preferredSourceId) {
    const explicit = cameraSources.find((s) => s.id === preferredSourceId);
    if (explicit) return explicit;
  }

  const camById = new Map(cameraSources.map((s) => [s.id, s]));

  if (activeScene) {
    if (selectedLayerId) {
      const selectedLayer = activeScene.layers.find((l) => l.id === selectedLayerId);
      const selectedCam = selectedLayer ? camById.get(selectedLayer.sourceId) : undefined;
      if (selectedCam) return selectedCam;
    }

    const sortedLayers = [...activeScene.layers].sort((a, b) => b.zIndex - a.zIndex);
    for (const layer of sortedLayers) {
      if (!layer.visible) continue;
      const cam = camById.get(layer.sourceId);
      if (cam) return cam;
    }
    for (const layer of sortedLayers) {
      const cam = camById.get(layer.sourceId);
      if (cam) return cam;
    }
  }

  return cameraSources[0] ?? null;
}

export interface StudioCameraUiResolution {
  targetSource: CameraSourceDefinition | null;
  status: 'idle' | 'live' | 'error';
  activeDeviceId: string;
  cameraLabel: string;
  errorMessage: string | null;
  sensorSize: { w: number; h: number } | null;
}

export function resolveEffectiveStudioCameraState(params: {
  targetSource: CameraSourceDefinition | null;
  runtimeEntry: SourceRuntimeEntry | undefined;
  videoDevices: ReadonlyArray<Pick<MediaDeviceDescriptor, 'deviceId' | 'label'>>;
}): StudioCameraUiResolution {
  const { targetSource, runtimeEntry, videoDevices } = params;
  if (!targetSource) {
    return {
      targetSource: null,
      status: 'idle',
      activeDeviceId: '',
      cameraLabel: 'Sin cámara en la escena',
      errorMessage: null,
      sensorSize: null,
    };
  }

  const runtimeStatus = runtimeEntry?.state.status ?? 'idle';
  const isLive = runtimeStatus === 'live' || runtimeStatus === 'paused';
  const uiStatus: 'idle' | 'live' | 'error' = isLive
    ? 'live'
    : runtimeStatus === 'error' || runtimeStatus === 'disconnected'
      ? 'error'
      : 'idle';

  const settingsDeviceId = runtimeEntry?.details.effectiveSettings?.deviceId?.trim() || '';
  const trackLabel = runtimeEntry?.details.activeTrackLabel?.trim() || '';
  const matchedById = settingsDeviceId
    ? videoDevices.find((d) => d.deviceId === settingsDeviceId)
    : undefined;
  const matchedBySourceId =
    targetSource.deviceId && targetSource.deviceId !== 'default'
      ? videoDevices.find((d) => d.deviceId === targetSource.deviceId)
      : undefined;
  const matchedByTrackLabel =
    !matchedById && trackLabel
      ? videoDevices.find((d) => d.label.trim() === trackLabel)
      : undefined;

  const activeDeviceId = isLive
    ? settingsDeviceId || matchedByTrackLabel?.deviceId || matchedBySourceId?.deviceId || ''
    : matchedBySourceId?.deviceId ||
      (targetSource.deviceId && targetSource.deviceId !== 'default' ? targetSource.deviceId : '');

  const cameraLabel = isLive
    ? trackLabel ||
      matchedById?.label ||
      matchedBySourceId?.label ||
      targetSource.deviceLabelHint?.trim() ||
      targetSource.name
    : matchedBySourceId?.label || targetSource.deviceLabelHint?.trim() || targetSource.name;

  const videoEl = runtimeEntry?.resources.videoElement;
  const hasFrameSize = videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0;
  const w = hasFrameSize
    ? videoEl.videoWidth
    : runtimeEntry?.state.intrinsicWidth || runtimeEntry?.details.effectiveSettings?.width || 0;
  const h = hasFrameSize
    ? videoEl.videoHeight
    : runtimeEntry?.state.intrinsicHeight || runtimeEntry?.details.effectiveSettings?.height || 0;

  return {
    targetSource,
    status: uiStatus,
    activeDeviceId,
    cameraLabel,
    errorMessage:
      uiStatus === 'error'
        ? runtimeEntry?.state.errorMessage ||
          (runtimeStatus === 'disconnected'
            ? `Cámara desconectada (${cameraLabel}).`
            : 'No se pudo iniciar la cámara seleccionada.')
        : null,
    sensorSize: isLive && w > 0 && h > 0 ? { w, h } : null,
  };
}
