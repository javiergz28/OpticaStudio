import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BOTTOM_DOCK_BREAKPOINTS,
  computeBottomDockLayout,
  type BottomDockTier,
} from '../src/components/dockLayout';
import { CameraViewport } from '../src/components/CameraViewport';

function createBaseViewportProps(
  overrides: Partial<React.ComponentProps<typeof CameraViewport>> = {}
): React.ComponentProps<typeof CameraViewport> {
  return {
    canvasRef: { current: null },
    aspectRatio: '9:16',
    resolutionWidth: 1080,
    resolutionHeight: 1920,
    sensorSize: { w: 1920, h: 1080 },
    cameraStatus: 'live',
    cameraLabel: 'FaceTime HD Camera (Built-in)',
    videoDevices: [
      { deviceId: 'facetime-hd', label: 'FaceTime HD Camera (Built-in)', kind: 'videoinput' },
      { deviceId: 'iphone-cont', label: 'Cámara de Continuity (iPhone 15 Pro Max)', kind: 'videoinput' },
    ],
    selectedVideoId: 'facetime-hd',
    onSelectVideoDevice: () => {},
    onRefreshDevices: () => {},
    cameraErrorMsg: null,
    onRetryCamera: () => {},
    rotation: 0,
    onRotate90: () => {},
    mirror: false,
    onToggleMirror: () => {},
    frozen: false,
    onToggleFreeze: () => {},
    zoom: 1,
    onChangeZoom: () => {},
    panX: 0,
    panY: 0,
    onChangePan: () => {},
    focus: {
      mode: 'auto',
      manualDistance: 50,
      apertureBlur: 0,
      areaX: 0.5,
      areaY: 0.5,
      areaSize: 'wide',
      peakingEnabled: false,
      selectingArea: false,
      aiTrackingEnabled: true,
      aiAutoFocus: true,
    },
    onChangeFocus: () => {},
    stabilization: { enabled: false, strength: 50 },
    onToggleStabilization: () => {},
    filterId: 'none',
    effectId: 'none',
    adjustments: {
      brightness: 0,
      contrast: 0,
      saturation: 0,
      temperature: 0,
      vignette: 0,
      softSkin: 0,
      effectIntensity: 65,
    },
    gridOverlay: 'none',
    ringLight: { enabled: false, intensity: 40, thickness: 18, temperature: 'neutral' },
    teleprompter: { enabled: false, text: '', speed: 4, fontSize: 22, playing: false, opacity: 80 },
    onChangeTeleprompter: () => {},
    branding: {
      showTimestamp: false,
      showLowerThird: false,
      lowerThirdName: '',
      lowerThirdTitle: '',
      cinemaFrame: false,
    },
    abSplitEnabled: false,
    abSplitPosition: 0.5,
    onChangeAbSplitPosition: () => {},
    eyedropperActive: false,
    onSampleColor: () => {},
    countdownValue: null,
    flashActive: false,
    isRecording: false,
    isRecordingPaused: false,
    recordingSeconds: 0,
    onCapturePhoto: () => {},
    onCaptureWindow: () => {},
    onShareDisplay: () => {},
    displayShared: false,
    onToggleRecord: () => {},
    onTogglePauseRecord: () => {},
    audioLevel: 38,
    recentMedia: [
      {
        id: 'm1',
        type: 'photo',
        url: 'data:image/png;base64,AA==',
        blob: new Blob(),
        mimeType: 'image/png',
        createdAt: 1,
        width: 1080,
        height: 1920,
        filterId: 'none',
        effectId: 'none',
        label: 'Foto 1',
      },
      {
        id: 'm2',
        type: 'photo',
        url: 'data:image/png;base64,AA==',
        blob: new Blob(),
        mimeType: 'image/png',
        createdAt: 2,
        width: 1080,
        height: 1920,
        filterId: 'none',
        effectId: 'none',
        label: 'Foto 2',
      },
    ],
    onOpenGallery: () => {},
    boothProgress: null,
    isScreenPipActive: false,
    isDualCamActive: false,
    isOutputPipActive: false,
    onToggleOutputPip: () => {},
    aiStatus: { segmenter: 'idle', detector: 'idle' },
    cinemaMode: false,
    onToggleCinemaMode: () => {},
    hiddenForGallery: false,
    studioDisplayPopover: {
      enabled: true,
      activeScene: null,
      sources: [],
      runtimeSources: [],
      selectedLayerId: null,
      onSelectOrAddDisplayLayer: () => {},
      onChangeDisplayCapture: () => {},
      onAddDisplaySource: () => {},
      onPlaceLayerBehindCamera: () => {},
      onMoveLayerToTop: () => {},
    },
    ...overrides,
  };
}

test('CP-P03-C3: computeBottomDockLayout respeta umbrales de escenario y presupuesto sin solapamiento', () => {
  const cases: Array<{ width: number; expectedTier: BottomDockTier; stacked: boolean; more: boolean }> = [
    { width: 320, expectedTier: 'narrow', stacked: true, more: true },
    { width: 380, expectedTier: 'narrow', stacked: true, more: true },
    { width: 559, expectedTier: 'narrow', stacked: true, more: true },
    { width: 560, expectedTier: 'compact', stacked: false, more: true },
    { width: 660, expectedTier: 'compact', stacked: false, more: true },
    { width: 697, expectedTier: 'compact', stacked: false, more: true }, // ventana 1280 con panel izq + inspector abiertos
    { width: 760, expectedTier: 'compact', stacked: false, more: true },
    { width: 819, expectedTier: 'compact', stacked: false, more: true }, // ventana 1440 con ambos paneles abiertos
    { width: 820, expectedTier: 'medium', stacked: false, more: true },
    { width: 925, expectedTier: 'medium', stacked: false, more: true }, // ventana 1280 con inspector abierto e izq colapsado
    { width: 1039, expectedTier: 'medium', stacked: false, more: true },
    { width: 1040, expectedTier: 'comfortable', stacked: false, more: false },
    { width: 1200, expectedTier: 'comfortable', stacked: false, more: false },
    { width: 1399, expectedTier: 'comfortable', stacked: false, more: false },
    { width: 1400, expectedTier: 'full', stacked: false, more: false },
    { width: 1600, expectedTier: 'full', stacked: false, more: false },
  ];

  for (const item of cases) {
    const plan = computeBottomDockLayout(item.width);
    assert.equal(plan.tier, item.expectedTier, `Tier inesperado en ancho ${item.width}px`);
    assert.equal(plan.stacked, item.stacked, `Stacked inesperado en ${item.width}px`);
    assert.equal(plan.showMoreControlsButton, item.more, `Más controles inesperado en ${item.width}px`);

    if (!plan.stacked) {
      assert.ok(
        plan.estimatedControlsBudgetPx <= item.width,
        `Presupuesto de controles (${plan.estimatedControlsBudgetPx}px) excede stageWidth (${item.width}px)`
      );
      const remainingForMetadata = item.width - plan.estimatedControlsBudgetPx;
      assert.ok(
        remainingForMetadata >= 200,
        `Ancho libre insuficiente (${remainingForMetadata}px) para metadatos en ${item.width}px`
      );
    }
  }

  assert.equal(computeBottomDockLayout(0).tier, 'compact');
  assert.equal(BOTTOM_DOCK_BREAKPOINTS.fullMin, 1400);
});

test('CP-P03-C3: CameraViewport renderiza dock adaptable sin overflow-x-auto y preserva controles esenciales en toda la matriz', () => {
  const widths = [380, 559, 660, 697, 820, 925, 1040, 1400];

  for (const width of widths) {
    const html = renderToStaticMarkup(
      React.createElement(
        CameraViewport,
        createBaseViewportProps({
          initialDockWidthPx: width,
        })
      )
    );

    const expectedPlan = computeBottomDockLayout(width);
    assert.ok(
      html.includes('data-testid="viewport-bottom-dock"'),
      `Falta dock en ancho ${width}`
    );
    assert.ok(
      html.includes(`data-dock-tier="${expectedPlan.tier}"`),
      `Falta data-dock-tier="${expectedPlan.tier}" en ancho ${width}`
    );
    assert.ok(
      html.includes('data-testid="dock-metadata-group"'),
      `Falta grupo de metadatos en ancho ${width}`
    );
    assert.ok(
      !html.includes('overflow-x-auto'),
      `No debe existir overflow-x-auto horizontal en el dock (${width}px)`
    );

    // Selector de cámara, refresco, resolución y vúmetro accesibles en todo ancho
    assert.ok(html.includes('aria-label="Seleccionar cámara activa"'));
    assert.ok(html.includes('aria-label="Actualizar cámaras conectadas"'));
    assert.ok(html.includes('1920×1080'));
    assert.ok(html.includes('aria-label="Nivel de entrada de micrófono"'));

    // Acceso directo a Foto, Pantalla/Compartir pantalla y Grabar siempre visible
    assert.ok(html.includes('aria-label="Tomar fotografía"'));
    assert.ok(html.includes('aria-label="Administrar pantallas y ventanas compartidas"'));
    assert.ok(html.includes('aria-label="Iniciar grabación"'));

    // Presencia de "Más controles" en tiers estrechos/compactos/medios y ausencia en comfortable/full
    if (expectedPlan.showMoreControlsButton) {
      assert.ok(
        html.includes('aria-label="Más controles"'),
        `Debe existir botón Más controles en tier ${expectedPlan.tier} (${width}px)`
      );
      assert.ok(html.includes('aria-haspopup="dialog"'));
    } else {
      assert.ok(
        !html.includes('aria-label="Más controles"'),
        `No debe mostrarse Más controles en tier ${expectedPlan.tier} (${width}px)`
      );
      assert.ok(html.includes('Galería'));
    }
  }
});

test('CP-P03-C3: dock muestra Reintentar, orientación vertical (V) y Pausar/Detener durante grabación activa', () => {
  const htmlRetry = renderToStaticMarkup(
    React.createElement(
      CameraViewport,
      createBaseViewportProps({
        initialDockWidthPx: 697,
        cameraStatus: 'error',
        sensorSize: { w: 0, h: 0 },
        cameraErrorMsg: 'Dispositivo ocupado',
      })
    )
  );
  assert.ok(htmlRetry.includes('aria-label="Reintentar conexión de cámara"'));
  assert.ok(htmlRetry.includes('1080×1920'));

  const htmlVerticalRec = renderToStaticMarkup(
    React.createElement(
      CameraViewport,
      createBaseViewportProps({
        initialDockWidthPx: 559,
        sensorSize: { w: 1080, h: 1920 },
        isRecording: true,
        isRecordingPaused: false,
        recordingSeconds: 12,
      })
    )
  );
  assert.ok(htmlVerticalRec.includes('data-dock-tier="narrow"'));
  assert.ok(htmlVerticalRec.includes('1080×1920 (V)'));
  assert.ok(htmlVerticalRec.includes('aria-label="Pausar grabación"'));
  assert.ok(htmlVerticalRec.includes('aria-label="Detener grabación"'));
  assert.ok(htmlVerticalRec.includes('aria-label="Tomar fotografía"'));
  assert.ok(htmlVerticalRec.includes('aria-label="Administrar pantallas y ventanas compartidas"'));

  const htmlCinema = renderToStaticMarkup(
    React.createElement(
      CameraViewport,
      createBaseViewportProps({
        initialDockWidthPx: 1280,
        cinemaMode: true,
      })
    )
  );
  assert.ok(!htmlCinema.includes('data-testid="viewport-bottom-dock"'));
});

test('CP-P03-C3: index.css no conserva reglas @container stage heredadas 660/760/920 ni ocultación de metadatos', () => {
  const cssPath = path.resolve(process.cwd(), 'src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  assert.ok(!css.includes('.stage-meta-group'));
  assert.ok(!css.includes('.stage-recent-strip'));
  assert.ok(!css.includes('.stage-pip-label'));
  assert.ok(!css.includes('min-width: 760px'));
  assert.ok(!css.includes('min-width: 920px'));
  assert.ok(!css.includes('min-width: 660px'));
});
