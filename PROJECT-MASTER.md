# PROJECT MASTER — ÓPTICA STUDIO PRO

> **Estado actual:** CP-P03-C3 disponible para validación física. El candidato `review/cp-p03-c3-camera` corrige el encuadre inicial del iPhone y el giro de la cámara activa. CP-P03-D sigue abierto. Se verificaron la reapertura y una grabación vertical de 31 s con dispositivos sintéticos en macOS. Resultados y orden de trabajo en la sección 23.
> **Repositorio maestro:** `https://github.com/javiergz28/OpticaStudio`
> **Commit base consolidado:** `28f38e640ebc8fa1c04ca968268dbbc2487d8702`
> **Plataforma prioritaria:** macOS Apple Silicon (ARM64) vía Electron + compatibilidad web operativa en Google AI Studio desde el mismo código fuente.

---

## 1. Visión del Producto

Evolucionar **Óptica Studio** desde una aplicación de cámara avanzada hacia **Óptica Studio Pro**: un estudio audiovisual multipista y multiescena comparable funcionalmente a **OBS Studio**, especializado en la **grabación de tutoriales técnicos y demostraciones de inteligencia artificial**, manteniendo intacta su identidad visual **Apple Liquid Glass**.

### Principios de Ingeniería y Restricciones Base

1. **Conservación total de funcionalidades existentes:** Todas las capacidades actuales (filtros IG/cinematográficos WebGL2, efectos visuales, cabina 4×, time-lapse, detección de movimiento, teleprompter, escáner QR/documentos, cuentagotas, histograma, galería IndexedDB y flujo de captura de ventanas) deben permanecer operativas durante toda la evolución.
2. **Mismo código fuente Web + macOS Desktop:** La app web en Google AI Studio y la app nativa Electron macOS ARM64 comparten el motor gráfico, de escenas y de audio, activando capacidades exclusivas de escritorio únicamente detrás de `window.opticaDesktop`.
3. **Sin funcionalidades simuladas:** Ninguna capacidad (ej. captura de audio por app aislada, códec hardware o cámara virtual) se declarará como compatible si no está soportada y verificada realmente en el runtime correspondiente.
4. **Preservación de la capa Electron/DMG externa:** No rehacer ni sobrescribir la infraestructura Electron, `electron-builder`, icono `.icns`, firma/notarización ni workflows ya estabilizados por el equipo externo. Cualquier extensión futura de IPC (ej. escritura incremental en disco) se diseñará de forma aditiva y en su checkpoint específico.

---

## 2. Auditoría Técnica del Estado Actual (CP-P00)

Análisis basado en la lectura directa del código base actual (`src/App.tsx`, `src/types/camera.ts`, `src/utils/canvasProcessor.ts`, `src/utils/webglEffects.ts`, `src/utils/aiVision.ts`, `src/utils/storage.ts`, `src/utils/audio.ts`, `src/components/CameraViewport.tsx`, `src/components/SidebarControls.tsx`, `src/components/GalleryView.tsx` y `electron/main.ts`).

### 2.1 Cámara y Dispositivos (`src/App.tsx`)

- **Acoplamiento monolítico:** `App.tsx` (2,115 líneas) gestiona simultáneamente UI, streams WebRTC, MediaRecorder, Web Audio, loop de renderizado 60fps, atajos y persistencia.
- **Límite fijo de fuentes de cámara:** Solo existen dos slots acoplados:
  - Cámara principal (`mediaStreamRef` + `videoElRef`).
  - Cámara secundaria fija (`secondaryStreamRef` + `secondaryVideoElRef` controlada por `dualCam`).
- **Ciclo de vida ligado al formato:** `startCameraStream()` mezcla la petición de `video` y `audio` en un mismo `getUserMedia()`, por lo que cambiar resolución (`resolutionPreset`) o relación de aspecto (`aspectRatio`) detiene y reinicia también el flujo de micrófono.

### 2.2 Sistema de Audio (`src/App.tsx`, `src/utils/audio.ts`)

- **Bus único en `setupAudioAnalyser()`:** Crea un `AudioContext` con una sola ruta de procesamiento (`micSource -> gainNode -> compressorNode -> analyser -> MediaStreamAudioDestinationNode`).
- **Audio de ventana/sistema sin mezcla granular:** Cuando `isScreenPipActive` está activo, `screenAudioSource` se conecta directamente a `analyser` y `dest` sin nodo `GainNode` propio, sin silencio independiente ni medición por canal.
- **Sin soporte multipista ni monitoreo:** No existen múltiples entradas de micrófono simultáneas, archivos multimedia con audio, compensación de latencia (lip-sync) ni bus de monitoreo con control de retorno.
- **Audio de efectos UI separado:** `src/utils/audio.ts` mantiene un segundo `AudioContext` (`sharedAudioCtx`) exclusivo para sonidos de obturador y cuenta regresiva.

### 2.3 Captura de Ventanas y Pantalla (`src/App.tsx`, `electron/main.ts`)

- Existen dos mecanismos separados:
  1. `captureOtherWindowScreenshot()`: llama `navigator.mediaDevices.getDisplayMedia()`, captura un único fotograma PNG y cierra el stream inmediatamente (solo sirve como foto en galería o imagen de fondo estática).
  2. `toggleScreenPip()`: abre un único `screenStreamRef` en vivo y lo delega a `renderCameraFrame()`, limitado a dos layouts hardcodeados (`'pip'` esquina circular/rectangular o `'screen-only'`).
- En Electron (`electron/main.ts`), `setDisplayMediaRequestHandler` invoca `desktopCapturer.getSources` y muestra `picker.html`. Solo gestiona un flujo activo por llamada y carece de metadatos persistentes de fuente (ID de ventana/pantalla en escena, estado de desconexión/reconexión, recorte por región).

### 2.4 Procesamiento Gráfico, WebGL2 y MediaPipe (`canvasProcessor.ts`, `webglEffects.ts`, `aiVision.ts`)

- **Buffers singleton globales:**
  - `canvasProcessor.ts` utiliza variables globales a nivel de módulo (`workCanvas`, `rawCanvas`, `pixelCanvas`, `blurCanvas`, `rotCanvas`, `segSampleCanvas`, `segMaskCanvas`, `segFgCanvas`, `prevStabLum`, `prevSegMask`).
  - `webglEffects.ts` utiliza un único `WebglPipelineState` global y realiza copias entre GPU (WebGL2) y Canvas 2D (`texImage2D` entrada → `drawImage(canvas)` salida) por cada pasada de color y efecto.
  - `aiVision.ts` usa singletons para `segmenterInstance`, `faceDetectorInstance` y **buffers temporales globales** (`prevAiAlpha`, `lastSegTs`, `lastDetTs`). Al usar `runningMode: 'VIDEO'`, alternar dos cámaras en la misma instancia corrompería el suavizado temporal EMA y los timestamps monotónicos.
- **Asignación en caliente en ruta 60fps:** En `canvasProcessor.ts` (línea ~1109), cuando `isScreenPipActive` está activo con un `effectId !== 'none'`, se crea `document.createElement('canvas')` **en cada fotograma**.
- **Segmentación sin canal alfa transparente:** `applyBackgroundSegmentation()` siempre reemplaza el fondo por un color sólido, desenfoque o imagen antes de devolver `filteredWorkCtx`, impidiendo superponer directamente al presentador recortado con transparencia sobre otra ventana (uso principal en tutoriales y demos de IA).
- **Readbacks síncronos en el hilo principal:** `computeHistogram()`, `computeMotionScore()`, `updateStabilizationDisplacement()`, `renderFocusPeakingOverlay()` y el fallback YCbCr realizan `getImageData()` sobre el hilo UI principal.

### 2.5 Separación Editor vs Salida Real (`CameraViewport.tsx`, `App.tsx`)

- **Canvas único acoplado:** `canvasRef` es simultáneamente:
  1. El lienzo donde dibuja el loop principal (`renderLoop`),
  2. El elemento visual mostrado dentro de `CameraViewport.tsx`,
  3. La fuente directa de `canvas.captureStream(60)` para grabación de video, captura de fotos y Picture-in-Picture flotante.
- Como consecuencia, cualquier transformación de inspección o comparación visual aplicada al flujo (por ejemplo A/B split wipe o zoom de comprobación) queda grabada en la salida final, y no existe un lienzo interactivo de escena para seleccionar, mover, redimensionar, recortar o alinear capas de forma independiente a la salida limpia ("Program Output").

### 2.6 Limitaciones del Sistema de Grabación (`App.tsx`, `storage.ts`)

1. **Acumulación íntegra en RAM:** `recordedChunksRef.current` almacena todos los fragmentos en memoria hasta `recorder.onstop`, creando un único `Blob` en RAM y duplicándolo al persistirlo en IndexedDB (`optica_studio_db`). Grabaciones largas de tutoriales en 1080p/4K (decenas de minutos) pueden provocar presión de memoria o fallo al guardar en IndexedDB.
2. **Sin streaming directo a disco en Desktop:** En Electron macOS no se escribe de forma incremental a un archivo temporal/final en disco (`~/Movies/...`) durante la grabación.
3. **Sin tolerancia a cierres inesperados:** Una interrupción antes de `onstop` descarta toda la grabación acumulada en RAM.
4. **Sin pistas de audio multipista independientes:** `MediaRecorder` en Chromium recibe un único `MediaStream` con una sola pista de audio mezclada; no permite grabar micrófono y audio de sistema/aplicación en pistas separadas para edición posterior.
5. **Disponibilidad de códecs dependiente del binario Chromium/Electron:** La selección `auto-mp4` (`avc1` + `mp4a`) depende del soporte real del runtime; si no está disponible, cae a WebM (`vp9/vp8`), sin notificación explícita previa ni remux/transcodificación asistida.
6. **Dependencia del hilo UI:** `captureStream(60)` está atado a `requestAnimationFrame` en el main thread, compitiendo con actualizaciones de React y readbacks `getImageData`.

---

## 3. Arquitectura Objetivo — Óptica Studio Pro

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                           ÓPTICA STUDIO PRO                             │
├──────────────────────┬──────────────────────────┬───────────────────────┤
│   SourceManager      │   SceneEngine / Store    │   AudioMixerEngine    │
│  - CameraSource[]    │  - Scene[]               │  - Multi-bus WebAudio │
│  - DisplaySource[]   │  - SceneLayer[] (zIndex) │  - Gain/Comp/Mute/Solo│
│  - ImageSource[]     │  - Transform + Crop      │  - Peak/RMS Meters    │
│  - MediaVideoSource[]│  - Layer Style & FX      │  - Monitor & Master   │
│  - Color/TextSource[]│  - Transitions           │  - Lip-sync Delay     │
└──────────┬───────────┴────────────┬─────────────┴───────────┬───────────┘
           │                        │                         │
           ▼                        ▼                         ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    GpuRenderPipeline (WebGL2 + MediaPipe)               │
│  - Caché de texturas y FBOs por fuente/capa (sin asignación por frame)  │
│  - Segmentación IA con soporte alfa transparente ('transparent')        │
│  - Instancias/contextos de estado temporal aislados por sourceId        │
└──────────────────────┬──────────────────────────┬───────────────────────┘
                       │                          │
                       ▼                          ▼
        ┌──────────────────────────┐ ┌──────────────────────────┐
        │   ProgramOutputCanvas    │ │   StudioEditorViewport   │
        │  (Composición limpia)    │ │  (Preview + Overlays UI) │
        │  -> Grabación / Foto     │ │  - Handles, Snap, Guías  │
        │  -> Floating Output PiP  │ │  - Teleprompter privado  │
        └──────────────┬───────────┘ └──────────────────────────┘
                       │
                       ▼
        ┌──────────────────────────────────────────┐
        │        Recording & Export Engine         │
        │  - Web: MediaRecorder + IndexedDB        │
        │  - Desktop: Streaming incremental a disco│
        │    + Metadata de proyecto/escena         │
        └──────────────────────────────────────────┘
```

### 3.1 Modelo de Fuentes Audiovisuales Independientes (`SourceManager`)

Cada fuente se registra una vez con un `sourceId` único y contador de uso por capas:

```ts
export type SourceKind =
  | 'camera'
  | 'window'
  | 'screen'
  | 'image'
  | 'video-file'
  | 'color'
  | 'text';

export type SourceStatus = 'idle' | 'initializing' | 'live' | 'paused' | 'disconnected' | 'error';

export interface StudioSource {
  id: string;
  kind: SourceKind;
  name: string;
  status: SourceStatus;
  intrinsicWidth: number;
  intrinsicHeight: number;
  hasAudio: boolean;
  muted?: boolean;
  // Referencia runtime no serializable en Registry separado (MediaStream, HTMLVideoElement, HTMLImageElement)
  config:
    | { kind: 'camera'; deviceId: string; preferredWidth: number; preferredHeight: number }
    | { kind: 'window' | 'screen'; displaySurfaceHint?: string; includeAudio: boolean }
    | { kind: 'image'; src: string; assetId?: string }
    | { kind: 'video-file'; src: string; loop: boolean; playbackRate: number }
    | { kind: 'color'; color: string; gradientEnd?: string }
    | { kind: 'text'; text: string; fontFamily: string; fontSize: number; color: string; bgGlass: boolean };
}
```

- **Compartición eficiente:** Dos escenas pueden usar la misma `camera` (`FaceTime HD`) sin abrir dos veces el hardware. Cuando ninguna capa visible referencia una fuente de archivo/cámara secundaria opcional, puede pausarse su decodificación o mantenerse caliente según preferencia de latencia de cambio de escena.
- **Reconexión limpia:** Si una ventana capturada se cierra (`track.onended`), la fuente pasa a `disconnected` preservando la geometría de la capa y permitiendo re-vincular otra ventana en un clic sin rehacer el layout.

### 3.2 Modelo de Escenas, Capas y Transformaciones

```ts
export interface LayerTransform {
  // Coordenadas normalizadas respecto al lienzo maestro (0..1) -> independiente de 720p/1080p/4K
  x: number;
  y: number;
  width: number;
  height: number;
  rotationDeg: number; // rotación libre (0..360) o pasos de 90°
  flipH: boolean;
  flipV: boolean;
  fitMode: 'contain' | 'cover' | 'stretch';
  // Recorte normalizado de la fuente original (0..0.49)
  crop: { top: number; right: number; bottom: number; left: number };
}

export interface LayerStyle {
  opacity: number; // 0..1
  blendMode: 'normal' | 'screen' | 'multiply' | 'overlay';
  shape: 'rect' | 'rounded' | 'circle' | 'squircle';
  cornerRadiusPx: number;
  borderWidth: number;
  borderColor: string;
  shadowBlur: number;
  shadowOpacity: number;
}

export interface LayerProcessing {
  filterId: FilterPresetId;
  effectId: VisualEffectId;
  adjustments: ColorAdjustments;
  stabilization: StabilizationSettings;
  focus: FocusSettings;
  background: BackgroundSegmentationSettings & {
    mode: BackgroundReplaceMode | 'transparent';
  };
}

export interface SceneLayer {
  id: string;
  sourceId: string;
  name: string;
  zIndex: number;
  visible: boolean;
  locked: boolean;
  transform: LayerTransform;
  style: LayerStyle;
  processing?: Partial<LayerProcessing>;
}

export interface SceneTransition {
  type: 'cut' | 'fade' | 'slide-left' | 'slide-up';
  durationMs: number;
}

export interface StudioScene {
  id: string;
  name: string;
  presetKind?: 'custom' | 'full-cam' | 'tutorial-pip' | 'split-50-50' | 'ai-demo-triptych';
  backgroundColor: string;
  transition: SceneTransition;
  layers: SceneLayer[];
}
```

### 3.3 Reutilización de WebGL2 y MediaPipe

1. **WebGL2 (`webglEffects.ts` → `WebglProcessor`):**
   - Mantener los 21 shaders de color grading (`COLOR_FRAG_SRC`) y 15 efectos (`EFFECT_FRAG_SRC`) ya calibrados.
   - Sustituir el singleton por caché indexado por `layerId` con texturas reutilizables y dos FBOs intermedios para encadenar `ColorGrade -> VisualEffect -> AlphaMask/RoundedRect` íntegramente en GPU.
   - Eliminar el canvas temporal creado por frame en `canvasProcessor.ts`.
2. **MediaPipe (`aiVision.ts`):**
   - Reutilizar la carga local offline (`/mediapipe/wasm` + `/mediapipe/models/*.tflite`).
   - Desacoplar el buffer temporal `prevAiAlpha` y el control de timestamps en un `Map<string, AiLayerRuntimeState>` indexado por `sourceId`, y utilizar instancias/contextos independientes si más de una fuente de cámara activa segmentación simultáneamente.
   - Incorporar `background.mode = 'transparent'` para extraer exclusivamente al presentador con canal alfa suavizado sobre cualquier ventana de código, terminal o demo de IA.

### 3.4 Separación Editor Visual vs Composición de Programa

| Aspecto | `ProgramCompositor` (Salida Real) | `StudioStageViewport` (Editor Visual) |
|---|---|---|
| **Propósito** | Renderizar exactamente lo que se graba, fotografía y envía a PiP | Permitir editar capas, encuadre y herramientas de apoyo |
| **Resolución** | Resolución nativa de proyecto (`1280×720`, `1920×1080`, `3840×2160` en 16:9 / 9:16 / etc.) | Escalada CSS/Canvas al panel del estudio |
| **Capas renderizadas** | Solo capas de la escena activa (y transición activa), branding de programa | Imagen del `ProgramCompositor` + overlays no destructivos |
| **Elementos excluidos de grabación** | Sin guías de tercios, sin cajas de detección facial, sin manijas de selección, sin teleprompter privado, sin zoom de inspección | Dibuja marcos de selección, handles de redimensionado/crop, guías snap, focus peaking y teleprompter |
| **Consumidores** | `captureStream(60)` (grabación), captura PNG, Picture-in-Picture flotante | Interacción puntero/teclado del operador |

### 3.5 Captura de Ventanas y Composición con Cámara del Presentador

- **Flujo de trabajo especializado para tutoriales y demos IA:**
  1. **Escena 1 (Intro):** Cámara principal a pantalla completa con LUT cinematográfico (`Cine 2383` / `Teal & Orange`) y Lower-Third del presentador.
  2. **Escena 2 (Tutorial / Demo IA):** Capa base `window` (IDE, navegador con modelo IA, terminal) con recorte opcional de barras del sistema + Capa `camera` encima en esquina (`squircle` / `circle` / `'transparent'` sin fondo mediante MediaPipe) con color grading independiente que no altera la legibilidad del texto en la app capturada.
  3. **Escena 3 (Vista Comparativa Split):** Capa ventana 65% izquierda + Capa presentador 35% derecha sobre fondo Liquid Glass oscuro.
- **Limitaciones reales de macOS documentadas:**
  - La captura de ventanas en Electron/Chromium depende del permiso del usuario en *Privacidad y seguridad → Grabación de pantalla*.
  - En macOS sin plugin ScreenCaptureKit nativo, `getDisplayMedia` captura audio mediante loopback del sistema (cuando está habilitado) y no aísla audio por PID/aplicación individual.

---

## 4. Plan Maestro de Checkpoints y Criterios de Aceptación

| Checkpoint | Nombre | Objetivo Principal | Criterios de Aceptación |
|---|---|---|---|
| **CP-P00** | Auditoría y arquitectura del estudio profesional *(Aprobado)* | Diagnosticar código real, diseñar arquitectura modular, modelo de escenas/fuentes y documentar hoja de ruta | `PROJECT-MASTER.md` aprobado; diagnóstico fiel al código real; cero regresión en código actual. |
| **CP-P01-A** | Modelo de datos y persistencia *(Completado)* | Definir esquema estricto de proyectos/escenas/fuentes/capas, operaciones puras, 7 plantillas iniciales y almacenamiento IndexedDB versionado independiente de la galería | Tipos estrictos en `src/types/studio.ts`; motor puro `src/engine/sceneEngine.ts`; 7 plantillas en `src/engine/scenePresets.ts`; `src/utils/studioStorage.ts` con migración/recuperación; pruebas automatizadas 9/9, `npm run lint` y `npm run build` en verde. |
| **CP-P01-B** | `SourceManager` y ciclo de vida de fuentes *(Completado)* | Gestionar en memoria de ejecución fuentes activas (`camera`, `window`, `screen`, `image`, `video-file`, `color`, `gradient`, `text`, audio) con propiedad explícita por consumidor, control de concurrencia, reconexión y liberación limpia | Múltiples cámaras y ventanas concurrentes compartidas sin duplicar hardware; cámara desacoplada de micrófono (`audio: false`); protección de pistas compartidas; 29/29 pruebas (`CP-P01-A` + `CP-P01-B`), `npm run lint` y `npm run build` en verde. |
| **CP-P01-C** | `ProgramCompositor` y composición audiovisual *(Completado)* | Implementar el compositor maestro multi-capa sobre `programCanvas` limpio separado del viewport visual | Orden `zIndex`, `crop`, `transform` normalizado, máscaras (`rect`, `rounded`, `circle`, `squircle`), opacidad, bordes/sombras, alpha transparente sin halos, transiciones `cut`/`fade`, caché de texturas WebGL2 y 53/53 pruebas (`CP-P01-A`+`B`+`C`), `npm run lint` y `npm run build` en verde. |
| **CP-P01-D** | Integración retrocompatible con la aplicación existente *(Completado)* | Conectar `SourceManager` + `ProgramCompositor` con `App.tsx` mediante hook dedicado preservando 100% de UI y funciones actuales | `Estudio`, `Filtros`, `Cabina`, `Grabación`, `Galería` y atajos operativos sin cambios visuales regresivos; `Legacy <-> Studio` con cesión segura de pistas; grabación, foto, cabina 4× y PiP alimentados desde `ProgramCanvas` en modo Studio; 68/68 pruebas, lint y build en verde. |
| **CP-P01-D0** | Apple 27 Experience & Liquid Glass *(Aprobado para refinamiento)* | Rediseñar la arquitectura de interfaz, sistema de diseño semántico Dark/Light, 4 materiales Liquid Glass, barra Apple 27, panel izquierdo organizador y salvaguarda de rendimiento en grabación sin alterar motores | Tokens semánticos `tokens.css`, 15 primitivas `src/components/glass/`, `TopBar` 3 zonas, `LeftStudioPanel` colapsable/fijable/redimensionable, `Modo Cine`, captura continua al visitar `Galería`, salvaguarda low-cost en grabación y 73/73 pruebas en verde. |
| **CP-P01-D0.1** | Refinamiento estético, proporciones y diseño adaptable *(Completado)* | Simplificar jerarquía de contenedores, eliminar cajas anidadas redundantes, corregir proporciones achatadas en desktop compacto (`960×640` a `1280×800`) y adaptar fluidamente sin `transform: scale()` | Superficie continua (`studio-chrome-bar` / `studio-chrome-panel`), Liquid Glass reservado a HUDs/popovers/modales/menús, dock inferior en 1 sola fila con CSS Container Queries (`@container stage`), inspector lado a lado desde `880px` con ancho `clamp(268px,24vw,368px)`, relación de aspecto intacta y 73/73 pruebas en verde. |
| **CP-P01-E** | Validación funcional, rendimiento y pruebas | Verificar ciclo completo multipista, estabilidad 60fps, consumo de memoria, legibilidad Liquid Glass y compatibilidad Web + Desktop macOS | Suite de pruebas ampliada, pruebas de regresión en navegador y lista de verificación física en macOS ARM64. |
| **CP-P02** | Editor visual interactivo de capas y plantillas Liquid Glass | Manipulación directa en el viewport (arrastrar, redimensionar, recortar, reordenar capas, snap guides) y panel de Escenas/Fuentes con estética Apple Liquid Glass | Selección/transformación por ratón en viewport; panel de Escenas y Fuentes integrado sin romper pestañas actuales; plantillas 1-clic. |
| **CP-P03** | Pipeline GPU WebGL2 + MediaPipe por capa y transparencia real | Refactorizar `webglEffects.ts` y `aiVision.ts` con caché GPU por capa/fuente y segmentación `'transparent'` | Presentador recortado con IA sobre ventana de app sin fondo sólido; LUTs/efectos independientes por capa; 0 asignaciones `createElement('canvas')` por frame. |
| **CP-P04** | Consola de Audio Multipista Profesional | Bus Web Audio por fuente (múltiples micrófonos, audio de ventana/sistema, clips) con ganancia, compresor, mute/solo, vúmetros y sync delay | Controles de volumen/mute por fuente; vúmetros independientes; mezcla exacta reflejada en la grabación. |
| **CP-P05** | Motor de Grabación de Alta Fiabilidad y Streaming a Disco (macOS) | Eliminar dependencia única de RAM en grabaciones largas mediante escritura incremental segura en Electron + detección real de códecs + recuperación | En Desktop macOS: escritura incremental a disco; en Web: `MediaRecorder` + IndexedDB; reporte real de códec y tamaño. |
| **CP-P06** | Herramientas de Productividad para Tutoriales y Demos IA | Clips B-roll, tarjetas de texto en capa, marcadores de capítulos durante grabación y perfiles de proyecto importables/exportables | Inserción de slides/videos B-roll; lower-thirds editables como capas; marcadores exportables; verificación integral web y macOS ARM64. |

---

## 5. Registro de Implementación `CP-P01-A` (Modelo de datos y persistencia)

### 5.1 Archivos Creados / Modificados

- `src/types/studio.ts`: Modelo estricto con versión de esquema (`CURRENT_STUDIO_SCHEMA_VERSION = 1`), uniones discriminadas para los 11 tipos de fuente (`camera`, `window`, `screen`, `image`, `video-file`, `color`, `gradient`, `text`, `microphone`, `system-audio`, `audio-file`), capas (`SceneLayer`), transformaciones normalizadas (`LayerTransform`, `LayerCrop`, `STUDIO_COORDINATE_SYSTEM`), estilos (`LayerStyle`), procesamiento por fuente compartida vs instancia (`LayerProcessing` con `background.mode = 'transparent'`), `AudioSourceSettings`, `RecordingProfile`, `SceneTransition`, `StudioPreset` y separación explícita de `SourceRuntimeState` y `SourceRuntimeResources`.
- `src/engine/sceneEngine.ts`: Operaciones puras e inmutables para crear/renombrar/duplicar/eliminar escenas de forma segura (impide eliminar la última escena y reasigna `activeSceneId`), gestionar fuentes, añadir/quitar capas sin destruir fuentes compartidas, reordenar `zIndex`, cambiar visibilidad/bloqueo, validar y acotar transformaciones/recortes, resolver procesamiento efectivo (`resolveEffectiveLayerProcessing`), detectar recursos activos (`containsRuntimeResources`) y validar integridad referencial (`validateProjectReferences`).
- `src/engine/scenePresets.ts`: 7 plantillas iniciales editables e independientes (*Cámara principal*, *Tutorial IA con pantalla y presentador flotante*, *Pantalla dividida*, *Comparativa entre dos aplicaciones*, *Demostración a pantalla completa*, *Reel vertical 9:16*, *Apertura y cierre*).
- `src/utils/studioStorage.ts`: Almacenamiento versionado en base de datos IndexedDB dedicada (`optica_studio_projects_db`, completamente separada de `optica_studio_db` de la galería para evitar `VersionError` y proteger capturas existentes) + puntero de proyecto activo en `localStorage`, sanitización anti-blobs grandes/objetos runtime, migración no destructiva `v0 -> v1`, recuperación limpia ante JSON corrupto, guardado controlado con debounce y adaptador inyectable para pruebas deterministas.
- `tests/studioModel.test.ts` y script `"test": "tsx --test tests/*.test.ts"` en `package.json`.

### 5.2 Resultados de Verificación (`CP-P01-A`)

- `npm test` (`tsx --test tests/*.test.ts`): **9/9 pruebas superadas** (creación/unicidad, duplicación con fuentes compartidas, eliminación segura, reordenamiento/bloqueo/clamping, overrides por instancia, serialización/persistencia, migración v0->v1 y recuperación ante JSON corrupto, bloqueo de recursos runtime en serialización, integridad de las 7 plantillas).
- `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
- `npm run build` (`vite build`): **compilado correctamente**.

### 5.3 Riesgos y Limitaciones Conocidas en `CP-P01-A`

- La persistencia real sobre `IndexedDB` del navegador/Electron se implementó siguiendo el patrón exacto de `src/utils/storage.ts`, pero la suite automatizada en Node.js validó la lógica de serialización, migración y recuperación mediante `createInMemoryStudioStorageAdapter()` (la verificación sobre IndexedDB real de Chromium/Electron se completará en `CP-P01-D/E`).
- Las 7 plantillas iniciales y el modo de fondo `'transparent'` son definiciones estructuradas listas para el motor, pero aún no se renderizan visualmente hasta implementar `CP-P01-B`, `CP-P01-C` y `CP-P03`.

---

## 6. Registro de Implementación `CP-P01-B` (`SourceManager` y ciclo de vida de fuentes)

### 6.1 Archivos Creados / Modificados

- `src/engine/sourceManager.ts`: Gestor central de recursos audiovisuales completamente desacoplado de React, UI, `App.tsx`, WebGL2, MediaPipe y Electron main. Implementa:
  - Registro en memoria por `sourceId` separando definición persistente (`StudioSource`), estado (`SourceRuntimeState`), metadatos reales (`SourceRuntimeDetails`), recursos vivos (`SourceRuntimeResources`), propietarios explícitos (`Map<string, SourceConsumer>`), control de tokens de operación (`operationToken` + `globalEpoch`) y limpieza determinista de listeners/tracks.
  - Adquisición independiente de cámaras (`audio: false`), lectura fiel de `getSettings()`/`getCapabilities()` y política de compartición de dispositivo físico (`reuse-existing`, `prefer-highest`, `reject-incompatible`).
  - Adquisición independiente de micrófonos (`video: false`), capturas concurrentes `window`/`screen` vía `getDisplayMedia`, compartición segura de pistas de audio entre capturas de ventana y `system-audio` mediante tabla `trackOwners`, y carga de `image`/`video-file`/`audio-file` con revocación exclusiva de Object URLs creadas por el gestor.
  - Fuentes gráficas (`color`, `gradient`, `text`) en estado `'live'` sin abrir hardware ni crear `MediaStream`.
  - Adaptadores inyectables (`MediaDevicesAdapter`, `MediaElementFactoryAdapter`, `AssetUrlAdapter`) y detección honesta de capacidades reales (`detectPlatformMediaCapabilities()`).
- `tests/sourceManager.test.ts`: Suite automatizada de 20 pruebas unitarias deterministas con adaptadores instrumentados.

### 6.2 Política de Estados y Propiedad

- **Estados válidos:** `idle` ↔ `initializing` → `live` ↔ `paused` → `disconnected` / `error` → `idle`.
- **Política de `paused`:** Mantiene viva la conexión física del stream (`track.enabled = false` solo en pistas no compartidas; `element.pause()` en archivos locales) para evitar reactivar cuadros de diálogo de permiso en macOS o perder la ventana compartida al reanudar.
- **Propiedad por consumidor:** Cada consumidor (`active-scene`, `staged-scene`, `preview`, `program-compositor`, `audio-mixer`, `custom`) se registra por identificador único de forma idempotente; las pistas físicas permanecen vivas mientras exista al menos un consumidor y ninguna otra fuente comparta la misma pista en `trackOwners`.

### 6.3 Resultados de Verificación (`CP-P01-B`)

- `npm test` (`tsx --test tests/*.test.ts`): **29/29 pruebas superadas** (20 de `tests/sourceManager.test.ts` + 9 existentes de `tests/studioModel.test.ts`) usando adaptadores simulados instrumentados en Node.js.
- `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
- `npm run build` (`vite build`): **compilado correctamente**.

### 6.4 Limitaciones, Riesgos y Pruebas Pendientes en macOS

- **Entorno Google AI Studio / Web:** `getDisplayMedia()` requiere gesto explícito del usuario en cada adquisición o reconexión; dentro de iframe web la captura de ventanas del sistema operativo puede estar restringida por políticas del navegador anfitrión.
- **Audio de sistema en macOS:** Sin extensión nativa ScreenCaptureKit, `desktopCapturer` + `setDisplayMediaRequestHandler` únicamente ofrece loopback de sistema cuando el usuario lo solicita y no permite aislar audio por aplicación/PID individual.
- **Pruebas físicas pendientes en macOS ARM64 (Apple Silicon):** Validar con hardware real la captura simultánea de cámara FaceTime HD + iPhone Continuity Camera + múltiples ventanas (`ChatGPT`, `VS Code`, `Google AI Studio`), la desconexión física USB/Continuity, el comportamiento real al minimizar ventanas en macOS (`onmute`/`onunmute`) y el selector IPC nativo `picker.html`.

---

## 7. Registro de Implementación `CP-P01-C` (`ProgramCompositor` y composición audiovisual)

### 7.1 Archivos Creados / Modificados

- `src/engine/programCompositor.ts`: Compositor audiovisual maestro de programa completamente desacoplado de React, `App.tsx`, `CameraViewport.tsx`, `SourceManager` (no adquiere ni detiene pistas), `aiVision.ts` y `webglEffects.ts`. Implementa:
  - **Resolución y matemática pura independiente del DOM:** `resolveOutputDimensions()`, perfil inicial `1920×1080 @ 30fps`, formatos estándar (`1080p`, `1440p`, `4K` horizontal, `1080×1920` vertical, `1080×1080` cuadrado), cálculo geométrico determinista `computeLayerRenderGeometry()` en orden explícito (`crop` normalizado sobre tamaño intrínseco → coordenadas/anclaje normalizados → `contain`/`cover`/`stretch` → `rotationDeg` + `flipH`/`flipV` → escala proporcional al lado menor respecto a 1080p) y composición matemática `compositeStraightAlphaPixel()`.
  - **Backend dual tras interfaz unificada `CompositorRenderBackend`:**
    1. `Webgl2CompositorBackend` (backend GPU principal): VAO/VBO único `[0..1]`, shader GLSL ES 3.00 con transformaciones afines en espacio clip (`rotationDeg`, `flipH`, `flipV`, pivote `anchor`), sub-rectángulo UV de `crop` + `contain` (`u_srcUvRect`, `u_contentMinUv`, `u_contentMaxUv`), máscaras SDF con suavizado AA (`rect`, `rounded`, `circle`, superelipse continua `squircle`), bordes nítidos, des-premultiplicación de alfa (`u_alphaMode`) para eliminar halos oscuros, caché de `WebGLTexture` por `sourceId` + `frameSignature` (evita `texImage2D` redundantes cuando el fotograma no ha cambiado), doble FBO reutilizable (`fboA`/`fboB`) para transición `fade`, caché estática `StaticGraphicRasterCache` para `gradient`/`text` y recuperación ante `webglcontextlost`/`webglcontextrestored`.
    2. `Canvas2dCompositorBackend` (respaldo y pruebas sin WebGL2): Cero asignaciones de `<canvas>` por fotograma en el bucle de renderizado (usa scratch buffers reutilizables solo para `fade`), sombra exterior dibujada **antes** de `ctx.clip()`, trazado exacto `traceMaskPathOn2dContext()` (`rect`, `rounded`, `circle`, `squircle`), bordes, modos de fusión (`blendMode`) y fuentes gráficas.
  - **Clase `ProgramCompositor`:** Mantiene invariable la referencia física `programCanvas`, excluye cualquier overlay de editor (guías, marcos, handles, teleprompter privado, cajas de detección), soporta inyección de superficies segmentadas con alfa mediante `setProcessedLayerSurface()`, planifica un único bucle temporal con control real de FPS (`24`/`25`/`30`/`60`) y `requestVideoFrameCallback`, protege fuentes salientes durante transiciones `fade` basadas en tiempo real (`getRequiredSourceIds()`) y aplica políticas ante fuentes no disponibles (`last-frame` con TTL, `hide`, `neutral-placeholder`) sin filtrar errores técnicos ni rutas privadas al lienzo de salida.
- `tests/programCompositor.test.ts`: Suite automatizada de 24 pruebas deterministas sobre matemática pura de píxeles, geometría, backends mock instrumentados (Canvas 2D y WebGL2) e integración con `SourceManager`.

### 7.2 Resultados de Verificación (`CP-P01-C`)

- `npm test` (`tsx --test tests/*.test.ts`): **53/53 pruebas superadas** (24 nuevas de `tests/programCompositor.test.ts` + 20 de `tests/sourceManager.test.ts` + 9 de `tests/studioModel.test.ts`).
- `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
- `npm run build` (`vite build`): **compilado correctamente**.

### 7.3 Alcance Real de Validación, Limitaciones y Pruebas Pendientes en macOS

- **Validación ejecutada en contenedor Linux sin binario Chromium/GPU físico:** Los shaders, caché de texturas, FBOs y eventos `webglcontextlost`/`webglcontextrestored` se verificaron mediante contexto WebGL2 simulado instrumentado, contexto 2D instrumentado y pruebas matemáticas de composición alfa por píxel (`compositeStraightAlphaPixel`), no sobre una GPU real Apple Silicon ni Chromium real.
- **Pendiente para `CP-P03` (GPU avanzado por capa):** En `Webgl2CompositorBackend`, la sombra exterior difuminada (`shadowBlurPx`) y los modos de fusión shader avanzados (`screen`, `multiply`, `overlay`) distintos de `normal` se ejecutan actualmente en `Canvas2dCompositorBackend` y quedarán unificados en GPU multipasada dentro de `CP-P03` junto a la refactorización de `webglEffects.ts` y `aiVision.ts`.
- **Pruebas físicas pendientes en macOS ARM64 (Apple Silicon):** Medir tiempo de composición por fotograma, uso de GPU Metal vía ANGLE/Chromium, `canvas.captureStream()` a 30/60fps con múltiples capas (ventana + cámara + imagen + texto), ausencia real de fugas VRAM tras 100+ cambios de escena y comportamiento real ante pérdida/restauración de contexto GPU.

---

## 8. Registro de Implementación `CP-P01-D` (Integración retrocompatible con la aplicación existente)

### 8.1 Arquitectura de Integración y Regla de Motor Único

Para integrar `SourceManager`, `ProgramCompositor` y `studioStorage` sin romper la ruta estable de grabación ni ejecutar dos motores en paralelo, se definió una arquitectura de **motor único seleccionable** gobernada por `StudioCoordinator` (`src/engine/studioCoordinator.ts`) y expuesta a React mediante `useStudioEngine` (`src/hooks/useStudioEngine.ts`):

```text
+-------------------------------------------------------------------+
|                         App.tsx / UI                              |
|  Estudio | Filtros | Cabina 4x | Grabación (+Lab) | Galería       |
+---------------------------------+---------------------------------+
                                  |
             +--------------------+--------------------+
             | (engineMode === 'legacy', por defecto)  | (engineMode === 'studio')
             v                                         v
+---------------------------+       +----------------------------------------+
| Legacy Engine (Estable)   |       | StudioCoordinator + useStudioEngine    |
| - cameraStreamRef         |<----->| - adoptExternalMediaStream()           |
| - screenStreamRef         | Handoff| - detachExternalMediaStreamOwnership()|
| - WebGL / Canvas2D        | pistas | - SourceManager (fuentes compartidas)  |
| - canvasRef -> MediaRec   | sin    | - ProgramCompositor (ProgramCanvas)    |
+---------------------------+ cierre | - IndexedDB (optica_studio_projects_db)|
                                     +-------------------+--------------------+
                                                         |
                                                         v
                                     +----------------------------------------+
                                     | Salida limpia compartida en Studio:    |
                                     | -> Blit 1:1 en canvasRef (Preview)     |
                                     | -> Captura PNG / Cabina 4x / PiP       |
                                     | -> ProgramCanvas.captureStream() (Rec) |
                                     +----------------------------------------+
```

### 8.2 Archivos Creados y Modificados (`CP-P01-D`)

- **`src/engine/engineCompatibility.ts`** *(nuevo)*: Define `EngineMode` (`'legacy' | 'studio'`), persistencia segura en `localStorage` (`optica_studio_engine_mode_v1`) y la matriz honesta `STUDIO_ENGINE_COMPATIBILITY_MATRIX` con niveles reales (`full`, `bridged-camera`, `legacy-overlay`, `experimental`, `partial`, `none`).
- **`src/engine/sourceManager.ts`** *(ampliado)*: Añade `adoptExternalMediaStream()` y `detachExternalMediaStreamOwnership()` para transferir la propiedad de `MediaStream` vivos entre el modo Legacy y `SourceManager` sin cerrar pistas físicas ni provocar re-autorizaciones innecesarias.
- **`src/engine/studioCoordinator.ts`** *(nuevo)*: Orquestador puro (sin React ni DOM obligatorio) entre `SourceManager`, `ProgramCompositor` y `StudioStorageAdapter`. Gestiona proyecto inicial (`createStarterStudioProject()`), bloqueo durante grabación (`setRecordingLocked`), transiciones `cut` / `fade`, cesión bidireccional `Legacy <-> Studio`, captura autorizada de ventana/pantalla, cambio de perfil de resolución/aspecto, preferencia y recuperación de backend (`auto` / `webgl2` / `canvas2d`), puentes `setProcessedCameraSurface()` y diagnóstico bajo demanda (`getDiagnosticsSnapshot()`).
- **`src/hooks/useStudioEngine.ts`** *(nuevo)*: Hook puente mínimo para React que encapsula `StudioCoordinator`, evita creación de streams duplicados, propaga errores/recuperaciones y sincroniza el estado reactivo sin acoplar el motor al ciclo de render de React.
- **`src/components/SidebarControls.tsx`** *(ampliado sin alterar pestañas)*: Añade la prop opcional `studioEnginePanel` y renderiza al final de la pestaña `Grabación` la tarjeta colapsable **"Laboratorio Experimental · Studio Engine"** conservando íntegramente el estilo Apple Liquid Glass.
- **`src/App.tsx`** *(integración retrocompatible)*:
  - Mantiene **Legacy Engine** como motor por defecto (o respeta `'studio'` si el usuario lo activó explícitamente, evitando carrera de arranque en `startCameraStream()`).
  - En modo `'studio'`, aplica puente de efectos/segmentación únicamente a la capa de cámara (`setProcessedCameraSurface`) cuando hay filtros/ajustes/segmentación activos y `null` para paso directo GPU sin copia cuando no los hay.
  - En modo `'studio'`, bloquea cambios estructurales mientras `isRecording === true`, alimenta foto PNG, cabina fotográfica 4×, `MediaRecorder` y monitor PiP flotante desde `getOutputCaptureCanvas()` (`ProgramCanvas`), y libera pistas limpiamente en `beforeunload`.
- **`tests/studioIntegration.test.ts`** *(nuevo)*: 15 bloques de prueba deterministas que cubren los 18 escenarios de integración `Legacy <-> Studio`, persistencia de proyecto y modo, protección de pistas en `fade`, bloqueo de grabación, recuperación `webglcontextlost -> Canvas2D`, puente de cámara procesada y validación de que Legacy permanece intacto.

### 8.3 Política de Propiedad de Medios, Restricciones y Recuperación

1. **Propiedad exclusiva de pistas físicas (`Legacy <-> Studio`):**
   - Al pasar de `Legacy -> Studio`, `App.tsx` entrega `cameraStreamRef` (vídeo), `microphone` (audio si existe) y `screenStreamRef` mediante `adoptExternalMediaStream()`, limpiando las referencias activas del pipeline Legacy sin detener las pistas.
   - Al pasar de `Studio -> Legacy`, `StudioCoordinator` transfiere de vuelta la propiedad con `detachExternalMediaStreamOwnership()` o permite a Legacy reanudar limpiamente sin dejar dos bucles activos consumiendo cámara ni micrófono.
   - Durante una grabación (`isRecording === true`), el cambio de motor, el cambio de backend y el cambio de resolución/aspecto permanecen bloqueados para evitar rupturas del `MediaStream` entregado a `MediaRecorder`.
2. **Limitaciones honestas vigentes en `CP-P01-D`:**
   - La edición visual interactiva por ratón de capas/recortes permanece diferida para `CP-P02`.
   - Los filtros WebGL2, ajustes de color y segmentación MediaPipe operan en `CP-P01-D` mediante puente sobre la capa de cámara únicamente; el recorte transparente `'transparent'` del presentador sobre ventanas y las LUTs GPU independientes por capa llegarán en `CP-P03`.
   - La consola multipista Web Audio y el streaming incremental a disco en macOS permanecen planificados para `CP-P04` y `CP-P05` respectivamente.
   - La compatibilidad de hardware Apple Silicon / Electron (`ANGLE/Metal`, `captureStream()`, `IndexedDB` real y permisos de pantalla macOS) sigue pendiente de validación física en `CP-P01-E`.
3. **Activación y recuperación rápida:**
   - **Activación experimental:** Abrir pestaña `Grabación` → expandir **"Laboratorio Experimental · Studio Engine"** → pulsar **"Activar Studio Engine"**.
   - **Recuperación:** El usuario puede volver a **Legacy Engine (Estable)** con un clic desde el mismo panel (o automáticamente ante un fallo crítico recuperable) o forzar el backend **Canvas 2D** si WebGL2 pierde el contexto durante pruebas.

### 8.4 Resultados de Verificación (`CP-P01-D`)

- `npm test` (`tsx --test tests/*.test.ts`): **68/68 pruebas superadas** (`15` nuevos bloques en `tests/studioIntegration.test.ts` + `24` en `tests/programCompositor.test.ts` + `20` en `tests/sourceManager.test.ts` + `9` en `tests/studioModel.test.ts`).
  - *Nota honesta de alcance:* Las 15 pruebas de integración en Node.js emplean adaptadores simulados/instrumentados (media, canvas 2D, WebGL2 stub e IndexedDB en memoria) y **no constituyen validación física** sobre Chromium/Electron/Metal/macOS ARM64.
- `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
- `npm run build` (`vite build`): **compilado correctamente**.
- `npm run desktop:build` (`icons:build && build && node scripts/build-electron.mjs`): **compilado correctamente** (`dist/`, `dist-electron/main.cjs`, `preload.cjs`, `picker-preload.cjs` sin modificar `electron/main.ts`, `electron/preload.ts` ni `electron-builder.yml` y sin generar `.dmg`).

---

## 9. Registro de Implementación `CP-P01-D0` (Apple 27 Experience & Liquid Glass)

### 9.1 Referencias Oficiales Apple HIG y Frontera Técnica Web/Electron

- **Alineación con Apple Human Interface Guidelines (Liquid Glass & Materials):**
  - Separación estricta entre **capa funcional Liquid Glass** (navegación flotante, controles sobre el visor, popovers, menús contextuales) y **capa de contenido** (lienzo audiovisual protagonista `CameraViewport`, cuadrícula de `Galería`), evitando apilar vidrio sobre vidrio o contaminar el video en vivo.
  - Jerarquía tipográfica Apple (`-apple-system`, `SF Pro Display / Text`, `SF Mono` con `tabular-nums` obligatorio en cronómetros, sensores, zoom, dimensiones y métricas técnicas).
  - Respeto explícito de accesibilidad (`prefers-reduced-transparency`, `prefers-reduced-motion`, foco visible con contraste alto y navegación por teclado).
- **Frontera técnica honesta (CSS Web/Chromium vs AppKit nativo):**
  - La experiencia visual está implementada mediante CSS moderno (`backdrop-filter`, gradientes especulares, hairlines adaptables y animaciones de resorte vía `motion/react`) compartida entre Web y Electron sin modificar `electron/main.ts`, `electron/preload.ts` ni añadir APIs privadas no documentadas. No equivale a `NSGlassEffectView` nativo de macOS SwiftUI/AppKit; mantiene compatibilidad completa con Chromium/Electron manteniendo margen seguro superior para los semáforos de macOS cuando `window.opticaDesktop.platform === 'darwin'`.

### 9.2 Arquitectura Visual, Materiales y Primitivas Creadas

- **Tokens y 4 Niveles de Material (`src/styles/tokens.css`, `src/index.css`):**
  - Variables semánticas duales para **Modo Oscuro profesional** (`.dark`, postura inicial predeterminada) y **Modo Claro** (`:root`), más variaciones `[data-glass-profile="clear | regular | tinted"]`.
  - **4 materiales diferenciados:**
    1. `.glass-clear`: máxima translucidez para HUD y controles flotantes directamente sobre el escenario audiovisual (perfil por defecto sobre el visor).
    2. `.glass-regular`: barra superior Apple 27, dock inferior y barra lateral izquierda.
    3. `.glass-dense`: inspector derecho, popovers, menús contextuales y modales para legibilidad numérica y técnica alta.
    4. `.glass-solid`: superficie opaca de alto contraste para `Transparencia reducida`, `prefers-reduced-transparency` y modo ligero automático durante grabación.
- **Preferencias, Accesibilidad y Salvaguarda de Grabación (`src/utils/appearanceSettings.ts`, `src/hooks/useAppearance.ts`):**
  - Persistencia aislada en `localStorage` (`optica_studio_appearance_v1` y `optica_studio_left_panel_v1`) sin interferir con `optica_studio_db` ni `optica_studio_projects_db`.
  - Salvaguarda automática (`autoLowCostOnRecord: true` por defecto): al iniciar `isRecording`, activa `[data-low-cost="true"]` degradando desenfoques pesados CSS a `glass-solid` para proteger FPS de `WebGL2`, `MediaPipe`, `ProgramCompositor` y `MediaRecorder`, restaurando el perfil visual al detener la grabación.
- **Sistema de 15 Primitivas Glass UI (`src/components/glass/`):**
  - `GlassButton`, `GlassIconButton`, `GlassToolbar`, `GlassSegmentedControl` (indicador deslizante continuo `layoutId` con resorte y navegación por flechas), `GlassSlider` (doble clic para restablecer), `GlassToggle`, `GlassSelect`, `GlassStatusIndicator` (únicamente estado real en ejecución), `GlassDisclosure`, `GlassPopover`, `GlassContextMenu`, `GlassTooltip`, `GlassSidebar` (animación de ancho con resorte), `GlassInspector` y `GlassDialog`.
- **Workspace de 5 Zonas (`TopBar.tsx`, `LeftStudioPanel.tsx`, `CameraViewport.tsx`, `SidebarControls.tsx`, `GalleryView.tsx`, `App.tsx`):**
  - **Barra superior Apple 27 (`TopBar.tsx`):** 3 zonas (identidad + toggle panel izquierdo, navegación segmentada continua `Estudio / Filtros / Cabina / Grabación / Galería`, indicador de estado real + popover de Apariencia + Modo Cine `C` + Inspector `H` + CTA principal).
  - **Panel izquierdo organizador (`LeftStudioPanel.tsx`):** arranca colapsado como rail estrecho de 56 px con iconos (`Escenas`, `Fuentes`, `Plantillas`, `Capas`), se expande mediante resorte entre `240px–380px` con manejador de redimensionado, fijación (`pinned`), cambio de motor `await` seguro antes de activar plantillas `STUDIO_PRESETS` e inspección honesta de capas (diferiendo edición directa en lienzo a `CP-P02`).
  - **Escenario protagonista y Modo Cine (`CameraViewport.tsx`, `App.tsx`):** maximiza el viewport central, incorpora menú contextual derecho (`GlassContextMenu`), salida limpia continua al visitar `Galería` (`hiddenForGallery` mantiene montado el canvas para no interrumpir una grabación en curso) y **Modo Cine** (`C` / `Esc` / menú nativo `toggle-cinema-mode`) que oculta barra superior, panel izquierdo, inspector derecho y dock inferior dejando únicamente el botón flotante de salida.
  - **Inspector derecho contextual (`SidebarControls.tsx`) y Galería (`GalleryView.tsx`):** migrados íntegramente a las primitivas `Glass*` y grupos plegables `GlassDisclosure` conservando el 100 % de controles existentes y añadiendo la sección `Apariencia y Material` en `Grabación`.

### 9.3 Resultados de Verificación (`CP-P01-D0`)

- `npm test` (`tsx --test tests/*.test.ts`): **73/73 pruebas superadas** (`5` nuevas suites en `tests/appearanceDesign.test.ts` + `68` pruebas previas de `CP-P01-A/B/C/D`).
- `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
- `npm run build` (`vite build`) y `npm run desktop:build`: **compilados correctamente** sin alterar `electron/main.ts`, `electron/preload.ts` ni `package.json`, y sin generar `.dmg`.
- *Alcance honesto:* La verificación de renderizado visual real en Chromium/Electron macOS ARM64 permanece diferida para `CP-P01-E` y motivó el refinamiento visual inmediato documentado en `CP-P01-D0.1` tras la primera inspección física en Mac.

### 9.4 Refinamiento Estético, Proporciones y Diseño Adaptable (`CP-P01-D0.1`)

Tras compilar e instalar la app en macOS ARM64 se identificaron dos defectos visuales prioritarios: exceso de tarjetas/cajas anidadas (múltiples islas translúcidas simultáneas) y sensación de interfaz achatada/comprimida en tamaños de ventana compactos (`960×640` a `1280×800`).

#### Diagnóstico de Causa Raíz
1. **Aplastamiento vertical en `960×640`:** `electron/main.ts` define `minWidth: 960, minHeight: 640`, pero `<main>` cambiaba a fila recién en `lg` (`1024px`). Entre `960px` y `1023px`, `GlassInspector` se apilaba debajo del visor (`max-h-[46vh]`), reduciendo la altura útil del escenario audiovisual a `~175px`.
2. **Desperdicio de altura y exceso de islas flotantes:** La cabecera flotante con márgenes exteriores y el dock inferior de 2 filas (`rounded-[20px]`) consumían `~188px` verticales adicionales y fragmentaban el estudio en cajas independientes con bordes, sombras y divisores redundantes.

#### Mejoras Implementadas (sin alterar motores ni dimensiones de `ProgramCanvas`)
- **Superficie continua de estudio (`tokens.css`, `index.css`, `TopBar.tsx`, `GlassContainers.tsx`):**
  - Se introdujeron las superficies integradas `.studio-chrome-bar` y `.studio-chrome-panel` ancladas limpiamente al borde de la ventana con divisores `hairline` (`1px`) y sombras atenuadas en controles anclados, reservando el material Liquid Glass elevado (`glass-clear`, `glass-regular`, `glass-dense`) estrictamente para HUDs sobre el visor, popovers, menús contextuales y modales.
  - `TopBar` unificado a `48px` (`h-12`) integrando el margen seguro de semáforos macOS (`pl-[78px]`) y acceso constante al panel lateral en todos los anchos.
- **Escenario protagonista y barra de transporte única (`CameraViewport.tsx`):**
  - El dock flotante de 2 filas pasó a una **única barra integrada de `48px` (`min-h-[48px]`)** gobernada por **CSS Container Queries (`@container stage` con `.stage-meta-group`, `.stage-pip-label`, `.stage-recent-strip`)**, liberando `>3×` altura útil para la cámara en `640px` de alto y evitando compresión vertical sin recurrir jamás a `transform: scale()`.
  - El escenario (`stageRef`) conserva íntegra su relación de aspecto (`ResizeObserver` + `fittedW × fittedH`) sobre un pozo neutro (`--studio-stage-well`) sin alterar jamás los píxeles reales de `ProgramCanvas`.
- **Simplificación de jerarquía en paneles y galería (`LeftStudioPanel.tsx`, `SidebarControls.tsx`, `GalleryView.tsx`, `App.tsx`):**
  - `GlassInspector` pasa a disposición lado a lado desde `min-[880px]` con ancho fluido `clamp(268px, 24vw, 368px)` (eliminando el colapso vertical en `960×640` y evitando estiramiento en ultrawide).
  - `GlassSidebar` expandido por debajo de `1160px` actúa como cajón superpuesto `.studio-sidebar-drawer` sin comprimir el visor central ni el inspector.
  - Eliminados divisores `.liquid-divider` duplicados entre `GlassDisclosure`, eliminadas cajas anidadas alrededor de escenas, fuentes, plantillas, muestras de color, QR, estado IA, diagnósticos y cabecera de `Galería`, sustituyendo las tarjetas pesadas por filas limpias con `divide-y` y mosaicos planos.
- **Verificación (`CP-P01-D0.1`):**
  - `npm test`: **73/73 pruebas superadas**.
  - `npm run lint`, `npm run build` y `npm run desktop:build`: **0 errores**, sin modificar `SourceManager`, `ProgramCompositor`, `StudioCoordinator`, `useStudioEngine`, `MediaRecorder`, `MediaPipe`, `electron/main.ts`, `electron/preload.ts` ni `package.json`.
  - *Alcance honesto pendiente:* La inspección visual física final sobre ventana macOS ARM64 (`960×640`, `1280×800`, `1440×900`, `1512×982`, `1728×1117`, `1920×1080`, ultrawide y pantalla completa) queda lista para validación directa en el Mac del equipo antes de pasar a `CP-P01-E`.

---

## 10. Plan Detallado de Validación Física macOS ARM64 (`CP-P01-E`)

*(Pendiente de aprobación explícita del usuario antes de ejecutar.)*

1. **Matriz de pruebas físicas en Mac Apple Silicon (Electron Desktop + Chrome/Safari):**
   - **Permisos y fuentes reales:** Cámara Continuity/USB + micrófono integrado/externo + captura de ventana vía `getDisplayMedia` / selector nativo Electron tras otorgar permiso en *Privacidad y seguridad → Grabación de pantalla*.
   - **Conmutación `Legacy <-> Studio` en caliente:** Verificar 0 reaperturas de cámara (`getUserMedia`), 0 cortes de micrófono, ausencia de fugas de pistas (`track.readyState`) y 0 bucles paralelos en Activity Monitor / DevTools Performance.
   - **Compositor GPU (`ProgramCompositor` + ANGLE/Metal):** Medir frame time (`p50`/`p95`) a 1080p30 y 1080p60 en escenas `ai-tutorial-pip` (ventana + cámara `squircle` + fondo), `fullscreen-demo` y transiciones `fade` de 350 ms durante 100 cambios consecutivos, vigilando memoria VRAM/JS Heap.
   - **Experiencia visual Apple 27, Liquid Glass y rendimiento en grabación:** Validar contraste y legibilidad de `Glass Clear` / `Glass Regular` / `Glass Dense` en modo Oscuro y Claro, superficie continua refinada en `CP-P01-D0.1`, transición continua a `Galería` durante grabación activa, degradación automática a `data-low-cost="true"` al pulsar Grabar, animación/fijación/redimensionado de `LeftStudioPanel`, Modo Cine (`C`/`Esc`) y ausencia de aplastamientos o desbordamientos en `960×640`, `1280×800`, `1440×900`, `1512×982`, `1728×1117`, `1920×1080`, ultrawide y pantalla completa macOS (incluyendo semáforos Electron).
   - **Salida y grabación real:** Verificar PNG limpio, Cabina 4×, PiP flotante y grabación continua WebM/MP4 desde `ProgramCanvas.captureStream()`, confirmando que los overlays de seguimiento facial y el teleprompter nunca aparecen en el archivo exportado.
   - **Persistencia real y recuperación:** Comprobar lectura/escritura real en IndexedDB (`optica_studio_projects_db`) independiente de la galería (`optica_studio_db`) y preferencias visuales (`optica_studio_appearance_v1`, `optica_studio_left_panel_v1`), además de recuperación ante pérdida simulada de contexto WebGL2 (`WEBGL_lose_context`) hacia `Canvas2dCompositorBackend`.


### CP-P01-D0.1 — Ajuste local de barra superior macOS

Se reserva espacio de 100 px para los controles nativos de ventana, altura de 52 px y navegación centrada por grid con laterales independientes. Se reduce el borde del segmento y se adapta la distribución a anchos compactos. Sin cambios en los motores audiovisuales ni en Electron. Validación visual pendiente de aprobación del usuario.


### CP-P01-E4 — Validación física inicial (2026-11-25)

- CP-P01-D0.1: usuario aprobó la corrección de barra superior; pruebas visuales sistemáticas de tamaños y apariencia siguen pendientes.
- App instalada en /Applications/Optica Studio.app; sin dispositivos simulados. macOS 27.2.1, ARM64. Compilación previa: 73/73 pruebas, lint y desktop:build correctos.
- Inventario físico confirmado mediante system_profiler: FaceTime HD Camera, cámara Continuity de iPhone, micrófono integrado MacBook Pro e iPhone (48 kHz).
- Interfaz real consultada mediante accesibilidad: indicador «En vivo», «Studio Engine activo», FaceTime HD seleccionada y micrófono predeterminado integrado seleccionado. El servicio de captura de vídeo y el de audio de Electron están activos; WebGL2 y MediaPipe iniciados según log. Esto no verifica por sí solo fotogramas, continuidad de pistas, audio audible ni latencia.
- La apertura automatizada del diagnóstico no fue reproducible; no se comprobó todavía captura de ventana, autorización del selector, cambio Legacy/Studio, reconexión ni continuidad de pistas. No se iniciaron grabaciones, no se accedió al contenido de ventanas ni se alteraron permisos.
- Estado: E4 en progreso. Próxima comprobación: Grabación → Laboratorio Experimental · Studio Engine → Ver diagnóstico; autorizar ventana de prueba no privada, verificar fuentes/pistas; alternar Legacy/Studio sin grabar y verificar continuidad/reconexión. Medición GPU y grabaciones corresponden a E5–E7.
- Advertencia observada: CSP bloquea solicitud de telemetría de MediaPipe; mantener CSP, no es evidencia de fallo de captura.
- Repositorio GitHub sin modificar; sincronizar correcciones locales y fuente consolidada cuando corresponda.

### Documentación de usuario — manual de Óptica Studio Pro

Incorporado por solicitud del usuario al plan. Redactar de forma incremental durante E4–E7 y consolidar en E8 con capturas reales de la versión aprobada, guía rápida y versión PDF A4 navegable, sin duplicar documentación ni publicar funcionalidades no verificadas. Mantener marca propia de Óptica Studio; usar sistema visual JG Next Gen V3 final (carpeta confirmada Brand_Javier_V3_1_JGNextGen) como identidad editorial, sujeto a revisar reglas y activos del manual de marca antes de maquetar.

Referencias Drive verificadas por listado:
- Branding: https://drive.google.com/drive/folders/1iO27jJQ9r9dYo_F1HnbrNQcf3ro27MA0
- Manual de marca A4: https://drive.google.com/file/d/1ScQjdVEE1rz4lmJOQp6y-KKC1th40DLl/view

Contenido previsto: instalación y permisos, interfaz y navegación, cámara y micrófono, captura de ventana y pantalla, escenas/fuentes y plantillas, diferencias Legacy/Studio experimental, filtros y encuadre, grabación y exportación, galería, atajos y modo cine, problemas frecuentes y límites conocidos. No presentar funciones experimentales como definitivas. Actualizar el manual cuando se incorporen nuevas capacidades.


### CP-P01-E4 — Corrección local de captura de pantalla

Tras el aviso del usuario se identificó una inconsistencia: StudioCoordinator podía autorizar una fuente de pantalla fuera de la escena activa (p. ej. Solo Cámara) sin incorporarla al programa. Se corrigió para seleccionar una escena existente con la fuente visible únicamente después de una autorización exitosa. Se añadió una prueba simulada de regresión (74/74 pruebas superadas), mensajes ante errores de captura y diagnóstico nativo de estado de permiso sin modificar las autorizaciones ni CSP. Lint y desktop:build correctos. Paquete ARM64 firmado ad hoc e instalado en /Applications/Optica Studio.app con datos existentes conservados. Falta verificar físicamente la autorización, selección, composición y continuidad del vídeo de pantalla. El fallo observado por el usuario podría tener también otra causa, incluyendo permisos de macOS.

**Manual de usuario:** diseño intuitivo y poco cargado, instrucciones breves, capturas anotadas, una tarea principal por página o sección, espacio en blanco y jerarquía visual del branding NextGen V3.1. Evitar documentación técnica interna en la guía de usuario.


### CP-P01-E4 — Retiro de simulación en la interfaz

Por decisión del usuario, la aplicación de producción no debe utilizar cámara sintética ni etiquetas DEMO. Se sustituyó renderSyntheticCameraFeed por un cuadro neutro sin contenido simulado, se retiró el estado demo y se eliminó la superficie procesada ficticia en Studio Engine cuando no hay cámara real. Se actualizaron nombres visibles de fuentes y plantillas, incluidos nombres exactos heredados al restaurar el proyecto, sin alterar IDs internos. El botón inferior del visor ahora acciona Compartir pantalla en vivo; la captura PNG permanece disponible en los controles existentes de Grabación. Pruebas 74/74, lint y desktop:build correctos, paquete instalado y arrancado. La validación física del selector y captura sigue pendiente; no confundir con pruebas simuladas.


## 11. Base consolidada para Google AI Studio — CP-P02-A

2026-11-25: el usuario confirma que ya puede compartir pantalla desde la versión local corregida. CP-P01-E4: captura operativa según comprobación del usuario; continuidad de pistas, audio de sistema, reconexión y pruebas físicas E5–E7 aún pendientes. La aprobación de sincronización no equivale a aprobar una distribución final.

### Reglas de producción obligatorias

- No introducir modo DEMO, cámara sintética, contenido multimedia simulado, pistas falsas, placeholders que imiten contenido real ni estados de éxito ficticios. Los mocks se limitan a tests. Mantener IDs técnicos heredados cuando sean necesarios por compatibilidad de proyectos, sin exponerlos al usuario.
- Toda fuente física debe conectarse realmente. Distinguir desconectada, conectando, activa, pausada, permiso denegado, dispositivo no disponible y error; mostrar errores concretos y acción de recuperación. Cancelar el selector voluntariamente no es un fallo. Nunca afirmar que hay vídeo/audio real si no existen pistas utilizables; no abrir permisos automáticamente ni degradar seguridad. Los fondos gráficos explícitamente elegidos por el usuario sí son fuentes legítimas.
- Conservar las correcciones locales: barra superior, identidad nativa, permisos Electron, selector de captura, cambio a escena con pantalla visible después de autorización, botón Compartir pantalla en el visor, retirada de cámara sintética y migración de nombres existentes. No reemplazar estos archivos por versiones antiguas de AI Studio.
- Mantener 74 pruebas actuales como mínimo, lint y desktop:build; validar hardware por separado.

### CP-P02-A — Editor visual (implementado)

- **Motor geométrico y restricciones (`src/engine/layerEditor.ts`):**
  - Selección por hit-test (`hitTestSceneLayerAtPoint`), arrastre normalizado (`computeLayerDragTransform`), redimensionado desde las 4 esquinas conservando relación de aspecto (`computeLayerCornerResizeTransform`), ajuste fino con teclado (`Arrow*` 0.01, `Shift+Arrow*` 0.04, `Alt+Arrow*` 0.002, `Escape` para deseleccionar), guías y ajuste magnético a bordes, márgenes seguros (`0.03`) y ejes centrales (`0.5`, anulable con `Alt`), bloqueo por capa (`locked`) y colocación rápida / proporción exacta del sensor.
  - Cuando existe una fuente compartida visible (`window` o `screen`) en la escena, la superposición de cámara se limita a un máximo del **50 % de ancho** y **50 % de área**, sin deformar la cámara ni el contenido compartido; las escenas solo cámara permiten hasta el **100 %**.
- **Coordinador y persistencia por escena (`src/engine/studioCoordinator.ts`, `src/hooks/useStudioEngine.ts`):**
  - Añadidos `getOutputDimensions`, `updateSceneLayerTransform` y `setSceneLayerLocked` con persistencia independiente por escena en `optica_studio_projects_db` (`studioStorage`) y actualización inmediata del `ProgramCompositor`, sin reiniciar fuentes de `SourceManager` ni alterar las dimensiones de `ProgramCanvas`.
- **Interfaz visual y accesibilidad (`src/components/CameraViewport.tsx`, `src/components/LeftStudioPanel.tsx`, `src/components/SidebarControls.tsx`, `src/App.tsx`):**
  - Superposición interactiva exclusiva de DOM sobre el visor (borde de selección, indicador de tamaño/bloqueo, 4 manejadores de esquina y líneas guía de alineación) completamente excluida de la salida de `ProgramCanvas` (foto, MP4 y PiP).
  - Menú contextual de clic derecho (`Editar/Deseleccionar capa de cámara`, `Bloquear/Desbloquear`), selección/bloqueo directo desde la pestaña `Capas` de `LeftStudioPanel`, e inspector discreto `Capa de Cámara en Escena` en `SidebarControls` (`Óptica`).
- **Verificación automatizada (`CP-P02-A`):**
  - `npm test`: **83/83 pruebas superadas** (74 previas + 7 pruebas unitarias en `tests/layerEditor.test.ts` + 2 pruebas de integración en `tests/studioIntegration.test.ts`, utilizando adaptadores simulados en Node.js).
  - `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
  - `npm run desktop:build`: compilación Web + Electron completada sin errores (`package-lock.json`, `electron/main.ts`, `electron/preload.ts` y `.github/workflows/*` sin modificar).
  - *Pendiente de validación física en macOS ARM64:* fluidez de arrastre/redimensionado a 60 fps con cámara FaceTime HD/Continuity y ventana compartida real, y comprobación de exportación limpia (PNG, MP4 y PiP flotante) sin artefactos de interfaz.

### CP-P02-B — Editor avanzado, estilos de cámara y composición profesional (implementado)

- **Corrección de errores de ejecución en vista previa (`src/components/glass/GlassContainers.tsx`):**
  - Corregido el anidamiento inválido `<button>` dentro de `<button>` en `GlassDisclosure` (el slot `badge` ahora es un contenedor hermano fuera del botón principal de acordeón, manteniendo el comportamiento visual y evitando errores de hidratación/DOM en React 19).
- **Eliminación de la restricción del 50 % (`src/engine/layerEditor.ts`, `src/engine/studioCoordinator.ts`, `src/components/SidebarControls.tsx`):**
  - La superposición de cámara puede escalarse libremente desde un pequeño recuadro (`8 %`) hasta el **100 %** de ancho y superficie incluso cuando hay una ventana o pantalla compartida visible (`OVERLAY_MAX_WIDTH_RATIO = 1`, `OVERLAY_MAX_AREA_RATIO = 1`, sin topes ni advertencias del 50 %).
- **Proporción independiente de cámara y encuadre sin distorsión (`src/types/studio.ts`, `src/engine/layerEditor.ts`, `src/engine/programCompositor.ts`):**
  - Añadido selector de proporción propia para la capa de cámara (`Sensor`, `16:9`, `4:3`, `9:16`, `3:4`, `1:1`, `Personalizada`) totalmente independiente del formato de salida de `ProgramCanvas` y diferenciada de la rotación en grados (`rotationDeg`).
  - Encuadre interno sin estiramientos (`cover` / `contain`), con `contentZoom` (`1×–4×`) y desplazamiento `contentOffsetX/Y` (`-100 %` a `+100 %`) aplicados directamente en `computeLayerRenderGeometry` y reflejados de forma equivalente en WebGL2 y Canvas2D.
- **Formas, estilos en vivo, sombra real y difuminado alfa perimetral sin halos (`src/engine/programCompositor.ts`, `src/engine/sceneEngine.ts`, `src/utils/studioStorage.ts`, `src/components/CameraViewport.tsx`):**
  - Soportadas las **6 formas** (`rect`, `square`, `rounded`, `squircle`, `circle`, `ellipse`), radio de esquina ajustable, interruptor real `Borde visible` (`borderEnabled` desacoplado de `borderWidthPx`), opacidad global independiente y sombra difuminada real tanto en **WebGL2** (pasada analítica `u_renderPass = 1` sin halos interiores) como en **Canvas2D** (superficies auxiliares reutilizables `layerScratch`/`maskScratch` cacheadas).
  - Añadido `featherPx` (`0` por defecto): atenuación suave hermítica hacia el interior del perímetro en **alfa recto** (`alphaMode: 'straight'`), compatible con las 6 formas, funcional con el borde desactivado, independiente de la opacidad global y preparado para componerse limpiamente junto a transparencia de sujeto (`hasTransparentSubject`) en `CP-P02-C`.
  - Todos los cambios se aplican en caliente desde `StudioCoordinator.updateSceneLayerStyle` / `updateSceneLayerTransform` / `applyAdaptableLayout` con bloqueo (`locked`) respetado, persistencia por escena en `studioStorage` y **0 reinicios de pistas** ni recreación de `ProgramCanvas`.
- **Inspector de cámara Liquid Glass y composición adaptable (`src/components/SidebarControls.tsx`, `src/App.tsx`):**
  - Reorganizado el inspector contextual en 6 secciones limpias con jerarquía ligera: **Transformación** (con botones rápidos de **Composición adaptable**: esquinas, centro, `PiP`, `Div. Horiz.`, `Div. Vert.` y `100 %`), **Proporción**, **Encuadre**, **Forma**, **Apariencia** e **Integración alfa**.
- **Notas para manual de usuario (branding NextGen V3.1):**
  - Documentar con instrucciones breves: diferencia entre *Proporción de cámara* y *Rotación*; ajuste libre hasta *100 %* incluso con pantalla compartida; recorte interno sin deformación (*Encuadre*); elección de las 6 formas con borde opcional; sombra difuminada y *Difuminado perimetral* para suavizar la integración sin halos; y diseños rápidos de *Composición adaptable*.
- **Verificación automatizada (`CP-P02-B`):**
  - `npm test`: **89/89 pruebas superadas** (83 previas actualizadas al escalado libre del 100 % + 6 nuevas pruebas en `layerEditor.test.ts`, `programCompositor.test.ts` y `studioIntegration.test.ts` usando adaptadores simulados en Node.js).
  - `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
  - `npm run build`, `npm run desktop:build` y `compile_applet` / `lint_applet`: compilación correcta sin tocar `package-lock.json`, `electron/main.ts`, `electron/preload.ts`, `electron-builder.yml` ni `.github/workflows/*`.
  - *Pendiente de validación física en macOS ARM64:* comprobación visual y de rendimiento GPU real sobre WebGL2/ANGLE/Metal y Canvas2D en Electron Desktop (sombras, `squircle`/`ellipse`/`circle`, `featherPx` sobre pantalla compartida real, proporción 16:9 / 9:16 / 1:1 y exportación limpia en PNG, grabación MP4/WebM y PiP flotante) antes de aprobar e iniciar `CP-P02-C`.

### CP-P02-C1 — Editor universal de capas y control completo de pantalla compartida (implementado)

- **Scope estricto de fase 1 (`CP-P02-C1`):** Generaliza el editor visual y el inspector para **cualquier capa visual compatible** (`camera`, `window`, `screen`, `image`, `video-file`, `color`, `gradient`, `text`) conservando intacto el aislamiento frente a fuentes de solo audio (`microphone`, `system-audio`, `audio-file`), sin implementar todavía el gestor de orden `zIndex`/visibilidad/plantillas de composición (`CP-P02-C2`) ni la segmentación/recorte inteligente de sujeto (`CP-P02-C3`).
- **Generalización geométrica y selección por `zIndex` (`src/engine/layerEditor.ts`, `src/engine/studioCoordinator.ts`, `src/hooks/useStudioEngine.ts`):**
  - Añadidas utilidades universales (`AUDIO_ONLY_SOURCE_KINDS`, `isVisualSourceEditable`, `isVisualKindEditable`, `findPrimaryVisualLayer`, `resolveTargetEditableLayer`, `clampVisualLayerTransformForScene`, `resolveLayerSourceAspectRatio`, `computeLayerAspectTransform`, `computeProportionalLayerTransform`, `computeScaledLayerWidthTransform`) manteniendo alias compatibles para código previo.
  - `hitTestSceneLayerAtPoint` ignora capas solo audio y evalúa visibilidad en **orden descendente real de `zIndex`**.
  - `updateSceneLayerTransform` valida en el coordinador que no se apliquen transformaciones geométricas a fuentes solo audio, respeta el bloqueo (`locked`) y aplica `clampVisualLayerTransformForScene` a cualquier capa visual.
  - `applyAdaptableLayout` admite `selectedLayerId`, `intrinsicWidth` e `intrinsicHeight` resueltos en caliente desde `sourceManager` para ubicar y escalar la capa seleccionada (`corner-*`, `center`, `camera-full`) conservando el comportamiento de `pip-overlay` y `split-*`.
- **Visor directo, atajos, panel de capas y selector contextual (`src/components/CameraViewport.tsx`, `src/components/LeftStudioPanel.tsx`, `src/components/SidebarControls.tsx`, `src/App.tsx`):**
  - El clic directo y los menús contextuales del visor (`CameraViewport`) operan sobre cualquier capa visual editable visible en orden descendente de `zIndex`; las capas al `100 %` conservan manejadores accesibles en las 4 esquinas interiores y etiqueta con nombre y tamaño real.
  - Los atajos de teclado (`Arrow*`, `Shift+Arrow*`, `Alt+Arrow*`, `Escape`) mueven cualquier capa visual seleccionada desbloqueada.
  - `LeftStudioPanel` → pestaña `Capas` permite seleccionar y bloquear/desbloquear **cualquier capa visual**, incluidas capas inferiores ocultas u ocluidas por otras superiores (p. ej. una ventana/pantalla bajo una cámara), mientras las fuentes de solo audio figuran honestamente como `Audio · sin geometría`.
  - `SidebarControls` añade una franja contextual (`Capa en edición`) con selector entre capas visuales de la escena, estado/resolución nativa viva (o CTA directo `Compartir ventana o pantalla` cuando no hay captura activa), aclaración explícita de que filtros/enfoque/IA de cámara no se aplican a `window`/`screen`, separación clara de `Cámara física` y `Zoom Digital del visor` (`Ampliación digital del visor`), y las 6 secciones contextuales (**Transformación**, **Proporción** con `Original` / `Sensor`, **Encuadre** con zoom interno de contenido + desplazamiento + **recorte independiente por los 4 bordes `crop` (`0–49 %`)**, **Forma**, **Apariencia** e **Integración alfa**) válidas para cualquier capa visual.
- **Control completo de pantalla/ventana compartida y adaptación dinámica (`src/engine/programCompositor.ts`):**
  - `buildSceneRenderPlan` lee en tiempo real `video.videoWidth` / `video.videoHeight` en cada fotograma, de modo que si el usuario redimensiona o cambia de orientación la ventana compartida en vivo el compositor adapta encuadre, `crop`, proporción y `diagnostics[].intrinsicWidth/Height` sin reiniciar pistas ni recrear `ProgramCanvas`, manteniendo aislamiento estricto de `setProcessedCameraSurface` (nunca filtra ni altera capas `window`/`screen`).
- **Notas para manual de usuario (branding NextGen V3.1):**
  - Explicar con pasos breves y capturas anotadas la diferencia entre: **Ampliación digital del visor** (zoom óptico/digital dentro del sensor de cámara), **Tamaño libre de capa** (escala de la caja en la escena hasta `100 %`), **Zoom interno y encuadre de contenido** (acercamiento dentro de la propia ventana o imagen sin deformarla) y **Recorte por bordes** (ocultar barras de título, pestañas o márgenes con superior/inferior/izquierdo/derecho); e indicar cómo seleccionar una ventana o fondo cubierto desde `Capas`.
- **Verificación automatizada (`CP-P02-C1`):**
  - `npm test` (`tsx --test tests/*.test.ts`): **95/95 pruebas superadas** (`89` previas + `6` nuevas pruebas específicas de `CP-P02-C1` en `tests/layerEditor.test.ts`, `tests/programCompositor.test.ts` y `tests/studioIntegration.test.ts`, ejecutadas en Node.js con adaptadores simulados).
  - `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
  - `npm run desktop:build` (`icons:build` + `vite build` + `build-electron.mjs`) y `compile_applet` / `lint_applet`: compilación correcta sin modificar `package-lock.json`, `electron/main.ts`, `electron/preload.ts`, `electron-builder.yml` ni `.github/workflows/*`.
  - *Pendiente de validación física en macOS ARM64:* comprobación real en Electron Desktop Apple Silicon con `desktopCapturer` compartiendo una ventana viva mientras se redimensiona, probando `crop` en los 4 bordes, `cover`/`contain`, `squircle`/`circle`, sombra, `featherPx` y captura/grabación limpia desde `ProgramCanvas` bajo WebGL2/ANGLE/Metal y Canvas2D sin pérdida de fluidez ni regresiones en 4K/PiP.

### CP-P02-C2 — Administración profesional de capas y composición multicapa (implementado)

- **Scope estricto de fase 2 (`CP-P02-C2`):** Implementa el administrador visual profesional de capas, adición/gestión segura de fuentes reales, composición multicapa avanzada y un historial acotado `Deshacer / Rehacer`, dejando **`CP-P02-C3`** (segmentación de fondo e integración alfa del presentador) pendiente para la siguiente etapa.
- **Panel `Capas` profesional y operaciones completas (`src/components/LeftStudioPanel.tsx`, `src/engine/sceneEngine.ts`, `src/engine/studioCoordinator.ts`, `src/hooks/useStudioEngine.ts`):**
  - Lista ordenada jerárquicamente de arriba (primer plano) hacia abajo (fondo) según `zIndex` descendente, eliminando etiquetas técnicas innecesarias (`z:{n}`).
  - Cada fila muestra icono por tipo de fuente, nombre editable inline (`doble clic` o menú `Renombrar`, `Enter`/desenfoque guarda, `Escape` cancela), indicador de selección visual, botón de visibilidad (`Eye`/`EyeOff`), bloqueo/desbloqueo (`Lock`/`Unlock`), estado real de conexión (`En vivo`, `Pausada`, `Desconectada`, `Error`, `Autorizar`, `Gráfica`) y agarre para arrastre vertical con línea indicadora de destino (`arriba`/`abajo`) + atajos de teclado (`⌥↑` / `⌥↓`).
  - Menú contextual completo (`GlassContextMenu` por clic derecho o botón `...`, y acciones rápidas en `CameraViewport`): **Renombrar**, **Ocultar / Mostrar**, **Bloquear / Desbloquear**, **Subir un nivel**, **Bajar un nivel**, **Traer al frente**, **Enviar al fondo**, **Duplicar capa** (comparte `sourceId` sin duplicar el `StudioSource` subyacente ni sus pistas), **Restablecer transformación**, **Restablecer apariencia** y **Eliminar de la escena** con confirmación (`GlassDialog`) y aviso reversible (`Deshacer`).
  - Separación estricta entre quitar una capa de una escena (`removeSceneLayer`) y eliminar una fuente huérfana del proyecto (`removeProjectSourceSafely`, bloqueado si la fuente sigue en uso en alguna escena o activa durante grabación).
- **Adición de fuentes reales y almacén binario local (`src/utils/studioAssetStore.ts`, `src/engine/sourceManager.ts`, `src/components/LeftStudioPanel.tsx`):**
  - Selector `+ Añadir` con soporte honesto y real para: **Cámara** (`enumerateDevices` real), **Ventana** (`getDisplayMedia`), **Pantalla** (`getDisplayMedia`), **Imagen**, **Vídeo** y **Audio local** (archivos reales persistidos como `Blob` en IndexedDB `optica_studio_assets_db` mediante referencia `optica-asset:*` con fallback en memoria y limpieza automática al borrar fuentes sin uso), **Texto**, **Color sólido**, **Degradado**, **Micrófono** (`enumerateDevices` real) y **Audio del sistema** (aviso transparente del comportamiento loopback en macOS sin inventar pistas falsas ni mezcladores ficticios).
  - Cancelar el selector de ventana/pantalla nunca deja fuentes ni capas rotas en la escena ni en el proyecto.
- **Composición multicapa avanzada (`src/engine/layerEditor.ts`, `src/components/SidebarControls.tsx`, `src/components/LeftStudioPanel.tsx`):**
  - Añadidas composiciones profesionales **Pantalla + cámara flotante** (`screen-main-cam-pip`), **Cámara + ventana flotante** (`cam-main-window-pip`), **Lado a lado** (`split-horizontal`), **Vertical apilada** (`split-vertical`), **Dos ventanas** (`dual-windows-side-by-side`), **Cuadrícula múltiple** (`grid-multi`) y **Libre** (`freeform`, que conserva posiciones manuales sin sobrescribir), con selección opcional de capas participantes (`participatingLayerIds`) y respeto absoluto de capas bloqueadas.
- **Continuidad audiovisual e historial acotado (`src/engine/compositionHistory.ts`, `src/engine/studioCoordinator.ts`, `src/App.tsx`):**
  - Reordenar, renombrar, ocultar/mostrar, duplicar, restablecer o estilizar capas **nunca reinicia pistas activas ni recrea `ProgramCanvas`**. Ocultar una capa preserva su transformación, estilo y procesamiento, omite su renderizado en `ProgramCompositor` y mantiene vivas las pistas; volver a mostrarla la reanuda sin abrir `getDisplayMedia` automáticamente.
  - Historial acotado `CompositionHistory` (máximo 40 estados serializables, sin almacenar recursos multimedia vivos) con soporte de **`Cmd+Z` / `Ctrl+Z`** (`Deshacer`), **`Cmd+Shift+Z` / `Ctrl+Shift+Z`** (`Rehacer`) y botones en `Capas`, agrupación automática de gestos continuos (arrastre/redimensionado en visor y deslizadores del inspector), persistencia inmediata de cambios restaurados y **cero llamadas a hardware** (`getUserMedia`/`getDisplayMedia`) al deshacer o rehacer.
- **Notas para manual de usuario (branding NextGen V3.1):**
  - Explicar con capturas anotadas: cómo funciona el orden de capas (las superiores tapan a las inferiores), reordenamiento por arrastre / `⌥↑` / `⌥↓`, diferencia entre **Ocultar capa** (mantiene ajustes y cámara viva), **Quitar de la escena** vs **Eliminar del proyecto**, añadir fuentes reales (`Ventana`, `Pantalla`, `Imagen`, `Vídeo`, `Texto`, `Fondos`) y uso de **Composiciones multicapa** + **`⌘Z` / `⇧⌘Z`** para experimentar sin miedo.
- **Verificación automatizada (`CP-P02-C2`):**
  - `npm test` (`tsx --test tests/*.test.ts`): **102/102 pruebas superadas** (`95` previas + `7` nuevas pruebas unitarias y de integración de `CP-P02-C2` en `tests/studioModel.test.ts`, `tests/layerEditor.test.ts` y `tests/studioIntegration.test.ts`, usando adaptadores simulados en Node.js).
  - `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
  - `npm run desktop:build` (`icons:build` + `vite build` + `build-electron.mjs`) y `compile_applet` / `lint_applet`: compilación correcta sin modificar `package-lock.json`, `electron/main.ts`, `electron/preload.ts`, `electron-builder.yml` ni `.github/workflows/*`.
  - *Pendiente de validación física en macOS ARM64:* comprobación real en Electron Desktop Apple Silicon de arrastrar/reordenar múltiples fuentes reales en vivo (cámara FaceTime HD/Continuity + ventana + imagen/vídeo local) sin cortes de grabación, persistencia real de `optica_studio_assets_db` tras reiniciar la app y fluidez de `⌘Z` / `⇧⌘Z`.

### CP-P02-C3 — Transparencia del presentador y visor limpio (2026-11-28)

- Desarrollo local independiente a partir de `DEV-P02C2`, integrado sobre la base `CP-P02-C2` sin sobrescribir archivos Electron (`electron/main.ts`, `electron/preload.ts`), `package-lock.json` ARM64, iconos ni `.github/workflows/*`.
- **Visor libre de superposiciones de detección:** Eliminados el marco verde y el rótulo `Sujeto N · XX%` del visor (`CameraViewport.tsx` y cualquier vista de programa/pantalla completa/Cinema/PiP); se conservan el reconocimiento interno (`FaceDetector`), el autofoco (`aiAutoFocus`) y la lectura técnica diagnóstica exclusivamente fuera del visor principal (`SidebarControls.tsx`). Los manejadores de transformación y redimensionado de la capa seleccionada (`selectedVisualLayer`) se mantienen intactos.
- **Transparencia real de sujeto:** Modo `Quitar fondo · Transparente` en **Filtros** cuando `studioPanel?.engineMode === 'studio'`. MediaPipe local (`ImageSegmenter`) genera máscara de confianza real (`384 px` lado mayor). `SubjectMatte` (`src/utils/subjectMatte.ts`) conserva alfa fraccional, inicializa sin fundido artificial en `0`/`1`, responde al movimiento y descarta historial tras cambio de fuente, geometría, ajustes o pausa (`> 250 ms`).
- **Aislamiento y fallbacks seguros:** La máscara se aplica al final del procesamiento aislado de cámara mediante `destination-in` dentro de `renderCameraFrame`; `ProgramCompositor` usa alfa recto (`hasTransparentSubject` / `alphaMode: 'straight'`) únicamente si se produjo y aplicó realmente una máscara. Capas `window`/`screen` no pasan por segmentación ni LUTs de cámara. Si el modelo está cargando o falla, se mantiene la cámara con fondo original (sin simular recorte), se registra el error con enfriamiento (`1500 ms`) y recuperación hacia CPU (`preferCpuSegmenter`). Los efectos geométricos incompatibles (`kaleidoscope-2`, `kaleidoscope-4`, `pop-art`, `pixelate`, `cyberpunk-glitch`, `vhs-retro`) se suspenden durante el recorte transparente; el modo `Legacy` conserva el fondo.
- **Pruebas y verificación:**
  - En este entorno de integración: `npm test` **107/107** (`102` anteriores + `5` nuevas pruebas unitarias en `tests/subjectMatte.test.ts`), `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`) **0 errores**, y `npm run desktop:build` (`icons:build` + `vite build` + `build-electron.mjs`) correcto.
  - Según registro externo de compilación macOS ARM64 (`DEV-P02C3`): empaquetado ARM64 y codesign ad hoc en `/Applications/Optica Studio.app` (`app.asar` SHA-256 `2ee24493776a8b120ce9fd37a05f2be43d0d3357b041f82e7f9187b9def81474`), y arnés aislado `tests/electron/c3-runner.cjs` + `tests/electron/c3-pixels.ts` (píxeles reales iguales en Canvas2D y WebGL2: ventana `[36,104,172,255]`, sujeto `[255,255,255,255]`, borde `[146,180,214,255]`; MediaPipe local sin red produjo máscara `384x216` con fallback al cargar, fallo controlado y recuperación CPU). Los patrones gráficos del arnés existen solo en pruebas, nunca como fuentes de producción. *No ejecutado todavía en hardware físico con persona real, cabello/manos ni FPS sostenidos.*
- **Manual NextGen V3.1:** Documentar `Filtros > Recorte de Sujeto con IA > Quitar fondo · Transparente`, botón `Restaurar fondo original`, sensibilidad/suavizado, capa de ventana debajo de cámara y estado de recuperación.
- **Estado de cierre:** Rechazado durante validación física inicial en macOS ARM64; sucedido por `CP-P02-C3-R1` y `CP-P02-C3-R2`.

### CP-P02-C3-R1 y CP-P02-C3-R2 — Calidad visual del recorte, colocación detrás de cámara y administrador múltiple de fuentes (2026-11-28)

- **Integración R1 + implementación R2 (`CP-P02-C3-R2`):** Consolidada la base local `OpticaStudio-CP-P02-C3-R1-sync.txt` y completado **`CP-P02-C3-R2`** manteniendo intactos `package-lock.json`, `electron/main.ts`, `electron/preload.ts`, `electron-builder.yml`, `.github/workflows/*`, iconos y `/public/mediapipe/*`.
- **Calidad visual del recorte del presentador (`src/utils/subjectMatte.ts`, `src/utils/aiVision.ts`, `src/utils/canvasProcessor.ts`, `src/engine/programCompositor.ts`, `src/App.tsx`):**
  - La inferencia neuronal sigue ejecutándose sobre el modelo local `selfie_segmenter_landscape.tflite` (`ImageSegmenter` vía GPU con respaldo automático CPU tras enfriamiento, sin descarga externa en runtime).
  - Refinado el postprocesado de máscara mediante **Filtro Guiado 3D en espacio YCbCr O(N) separable (`refineGuidedAlpha`)** con buffers reutilizables de cero asignaciones por fotograma, separación cromática para bordes isoluminantes, bloqueo de interior/fondo definidos y suavizado perimetral más ceñido (`applySubjectAlpha`).
  - `SubjectMatte` incorpora respuesta temporal adaptativa ante movimiento rápido de sujeto sin fundidos artificiales y manteniendo historial por geometría/fuente/pausa.
  - Descontaminación de color de borde en CPU (`decontaminateEdgeColors`) y en GPU (`Webgl2CompositorBackend`, muestreo 4-vecino protegido estrictamente bajo `u_hasTransparentAlpha == 1 && u_alphaMode == 1 && a > 0.005 && a < 0.92`) combinada con carga de textura `gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL = 1` cuando el canal alfa premultiplicado proviene del lienzo procesado de cámara (`alphaMode: 'premultiplied'`).
- **Profundidad intuitiva y colocación detrás de cámara (`src/engine/studioCoordinator.ts`, `src/engine/layerEditor.ts`, `src/components/LeftStudioPanel.tsx`, `src/components/SidebarControls.tsx`):**
  - Las fuentes de captura nuevas o reutilizadas (`screen` / `window`) se insertan por defecto **detrás de la capa de cámara** (`placement: 'behind-camera'`) en la escena activa sin cubrir automáticamente al presentador.
  - Controles rápidos en 1 clic (`Detrás de cámara`, `Traer al frente`, `Subir`, `Bajar`, `Al fondo`) en `Capas` y en el inspector, más aviso contextual no intrusivo cuando una ventana/pantalla queda detrás de una cámara opaca a pantalla completa (`100 %`).
  - Nuevas composiciones rápidas **`Pantalla + presentador transparente`** (`screen-main-transparent-presenter`) y **`Pantalla + ventana PiP`** (`screen-main-window-pip`), con selectores explícitos **Principal** y **Secundaria** en el inspector y `Deshacer / Rehacer` en un único paso sin reabrir hardware.
- **Administrador profesional de múltiples pantallas y ventanas (`src/engine/sourceManager.ts`, `src/components/CameraViewport.tsx`, `src/components/LeftStudioPanel.tsx`, `src/App.tsx`):**
  - Soporte simultáneo real de varias pantallas y ventanas en vivo dentro de la misma escena/proyecto con `sourceId`/`layerId` únicos, numeración automática legible, resolución nativa viva (`W×H`), renombrado no destructivo (`renameProjectSource`), reutilización en otras escenas sin nueva captura (`+ Detrás`), selector Liquid Glass **Fuentes compartidas** anclado sobre **Compartir pantalla** en `CameraViewport` y enrutamiento de audio por fuente (`Map<string, MediaStreamAudioSourceNode>`) para evitar desconectar capturas previas.
  - **`Cambiar captura` no destructivo (`reconnectSource(..., { force: true })`):** Conserva intacto el `MediaStream` activo y su estado `'live'` si el usuario cancela el selector nativo (`AbortError` o `NotAllowedError` en Chromium/Electron) y detiene la pista previa únicamente tras confirmar la nueva captura.
  - **Visor limpio conservado:** Cero recuadros o porcentajes de detección (`Sujeto 1`, `%`) sobre `CameraViewport` ni sobre la salida `ProgramCanvas`.
- **Verificación automatizada en Node.js (`CP-P02-C3-R2`):**
  - `npm test` (`tsx --test tests/*.test.ts`): **117/117 pruebas superadas** (110 heredadas de R1 + 7 nuevas pruebas de `CP-P02-C3-R2` en `subjectMatte.test.ts`, `programCompositor.test.ts`, `sourceManager.test.ts`, `layerEditor.test.ts` y `studioIntegration.test.ts` mediante adaptadores simulados).
  - `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
  - `npm run desktop:build` (`icons:build` + `vite build` + `build-electron.mjs`): compilación limpia sin archivos `*sync*` en la distribución final.
  - *Pendiente de validación física en macOS ARM64:* comprobación real en Electron Desktop Apple Silicon con WebGL2/ANGLE/Metal, cámara real en movimiento, cabello/manos sobre pantalla compartida y captura simultánea de varias ventanas/pantallas antes de aprobar `CP-P02` o iniciar `CP-P03-A`.

---

## 12. Auditoría Técnica Profunda del Pipeline Audiovisual (`CP-P03`)

Auditoría realizada directamente sobre los 9 módulos del motor audiovisual antes de iniciar implementaciones de `CP-P03`:

1. **`src/utils/webglEffects.ts`:**
   - Mantiene un singleton global (`state: WebglPipelineState | null`, `webglUnavailable`) sobre un único `<canvas>` WebGL2 con `preserveDrawingBuffer: true` y una única textura compartida.
   - Redimensiona `canvas.width/height` globalmente cuando cambia el tamaño de entrada; el shader escribe `outColor = vec4(..., 1.0)` (destruyendo alfa si se usara sobre superficies transparentes) y `dstCtx.drawImage(canvas, ...)` fuerza lectura/copia GPU→CPU 2D por cada pasada (`applyWebglColorFilter` y `applyWebglVisualEffect`), provocando múltiples subidas de textura por fotograma al entrar luego en `ProgramCompositor`.
   - Carece de limpieza explícita (`disposeWebglEffects`) y manejador de pérdida de contexto WebGL (`webglcontextlost`/`restored`).
2. **`src/utils/aiVision.ts` y `src/utils/subjectMatte.ts`:**
   - `SubjectMatte` está limpio y desacoplado del DOM, pero `aiVision.ts` mantiene una única instancia global `subjectMatte`, `matteSource`, `matteGeometry`, `lastSegTs`, `lastDetTs` y lienzos scratch compartidos (`segInputCanvas`, `segOutCanvas`, `segOutImgData`, `detInputCanvas`).
   - Con dos cámaras o fuentes con segmentación simultánea en el mismo fotograma, `setAiSegmentationSource` reiniciaría el buffer temporal en cada alternancia, anulando la estabilidad de `SubjectMatte`.
   - `FaceDetector` fija `inW = 320` en lugar de escalado proporcional por lado mayor (`384`) o seguimiento por fuente; falta `disposeAiVision()` para liberar explícitamente `ImageSegmenter`/`FaceDetector` y lienzos auxiliares.
3. **`src/utils/canvasProcessor.ts`:**
   - Buffers globales compartidos a nivel de módulo (`workCanvas`, `rawCanvas`, `pixelCanvas`, `blurCanvas`, `rotCanvas`, `stabCanvas`, `prevStabLum`, `stabCompX`, `stabCompY`, `segSampleCanvas`, `segMaskCanvas`, `segFgCanvas`, `prevSegMask`, `calibratedBgYCbCr`, `prevMotionBuffer`, `motionSampleCanvas`). Dos cámaras o vídeos simultáneos corrompen la estabilización, el fondo calibrado YCbCr y la máscara temporal entre sí.
   - Asignaciones por fotograma en ruta caliente: `document.createElement('canvas')` cuando `screenSource` y `effectId !== 'none'`; `new Float32Array(STAB_W * STAB_H)` + `getImageData` síncrono en `updateStabilizationDisplacement`; `createImageData` / `getImageData` en `applyBackgroundSegmentation` y `renderFocusPeakingOverlay`; `bgImageCache` (`Map`) sin poda ni liberación de `blob:` URLs obsoletas.
4. **`src/App.tsx`, `src/engine/studioCoordinator.ts` y `src/hooks/useStudioEngine.ts`:**
   - **Cuello de botella mono-cámara:** El bucle principal en `App.tsx` procesa únicamente la primera cámara (`getActiveCameraVideoElement()`) sobre un único `processedCameraCanvasRef` y llama a `coordEngine.setProcessedCameraSurface(...)`, el cual resuelve únicamente `this.project.sources.find((s) => s.kind === 'camera')`. Cámaras secundarias, capas `video-file` y capas duplicadas con `overrideSourceProcessing: true` (`SceneLayer.processing` ya tipado en `src/types/studio.ts`) quedan sin procesamiento independiente.
   - **Doble copia de presentación:** En modo Studio, `App.tsx` copia cada fotograma del `ProgramCanvas` WebGL2 de salida (`1080p`/`4K`) a otro `<canvas>` 2D en `CameraViewport` mediante `ctx.drawImage(progCanvas, ...)` a 60 fps, duplicando ancho de banda de composición y lectura.
5. **`src/engine/programCompositor.ts`:**
   - `Webgl2CompositorBackend` ejecuta `gl.getUniformLocation(...)` en **cada uniforme, cada capa y cada fotograma** dentro de `drawTexturedLayerQuad`, `drawSolidQuad`, `drawShadowQuad`, `bindCommonStyleUniforms` y `renderFadeTransition` en lugar de cachear ubicaciones al compilar el programa; además instancia `new Float32Array(...)` en cada matriz/transición.
   - `Webgl2CompositorBackend` ignora `cmd.blendMode` (`screen`, `multiply`, `overlay` solo están activos en `Canvas2dCompositorBackend`).
   - `StaticGraphicRasterCache` y `computeFrameSignature` usan `JSON.stringify` por fotograma sobre capas gráficas.
   - `pruneUnusedResources()` no purga entradas obsoletas de `this.processedSurfaces` (`Map<string, ProcessedLayerSurface>`), quedando retenidas hasta recibir `null` explícito.
   - `Canvas2dCompositorBackend` ejecuta trigonometría/potencias por píxel en CPU al cambiar dimensiones/forma/difuminado (`applyPerimeterFeatherToRgbaBuffer`) y usa `ctx.shadowBlur` por software cuando cae a Canvas2D.
6. **`src/engine/sourceManager.ts`:**
   - La gestión de pistas, `trackOwners`, `operationToken`, `cleanupCallbacks` e IndexedDB (`optica_studio_assets_db`) es sólida. Requiere enlazar el ciclo de desconexión/eliminación de fuentes con el registro de contextos de procesamiento por fuente/capa para liberar automáticamente `SubjectMatte`, texturas GPU y `processedSurfaces` sin fugas.

---

## 13. Alcance Técnico Concreto de `CP-P03-A` (Pendiente de aceptación física de `C3`)

> **Regla de parada:** No iniciar la implementación de `CP-P03-A` hasta confirmar la aceptación física de `CP-P02-C3-R2` en macOS ARM64.

1. **Aislamiento de estado por fuente/capa (`ProcessingContext`):**
   - Encapsular los buffers de `canvasProcessor.ts`, `webglEffects.ts` y `SubjectMatte` (`aiVision.ts`) por clave determinista (`sourceId` por defecto, o `layerId` cuando `layer.overrideSourceProcessing === true`), eliminando las variables globales compartidas entre cámaras.
2. **Pipeline multi-fuente conectado a `ProgramCompositor`:**
   - Sustituir el puente único `setProcessedCameraSurface` por procesamiento multi-fuente sobre `ProgramCompositor.setProcessedLayerSurface(targetKey, ...)`, dando soporte a múltiples cámaras, `video-file` y overrides por capa sin contaminar jamás `window` ni `screen`, manteniendo compatibilidad con el modo `Legacy`.
3. **Eliminación de asignaciones en caliente y caché GPU:**
   - Pre-asignar buffers reutilizables por contexto (eliminando `createElement('canvas')`, `new Float32Array` y `createImageData` por fotograma en ruta crítica); cachear `WebGLUniformLocation` y matrices en `Webgl2CompositorBackend`; soportar `blendMode` consistente en WebGL2 y podar `processedSurfaces` + `bgImageCache` + contextos huérfanos en `SourceManager` y `ProgramCompositor.pruneUnusedResources()`.
4. **Conservación estricta:**
   - Cero regresiones sobre `CP-P02-C1`, `CP-P02-C2` y `CP-P02-C3` (sin rótulos ni cajas de sujeto en visores; `SubjectMatte` y fallbacks íntegros).

---

## 14. Hoja de Ruta Oficial Actualizada

- `CP-P02-C3-R1 / CP-P02-C3-R2`: Calidad visual del recorte y administrador múltiple de fuentes — **Implementado y verificado en pruebas automatizadas Node/TS; pendiente de validación y aceptación física en macOS ARM64**.
- **`CP-P03` (`CP-P03-A` .. `CP-P03-E`)**: Motor audiovisual profesional de alto rendimiento — contextos por fuente/capa, unificación GPU WebGL2/Metal vía ANGLE, eliminación de copias intermedias y optimización sostenida en 1080p/4K Apple Silicon.
- **`CP-P04`**: Audio multipista, mezcla en tiempo real, monitorización y sincronización A/V.
- **`CP-P05`**: Grabación incremental en disco (IPC Electron seguro) y recuperación ante cortes o fallos.
- **`CP-P06`**: Productividad de estudio, perfiles, atajos avanzados y flujo de edición profesional.
- **`CP-FINAL`**: Auditoría integral de código, manual de usuario NextGen V3.1 completo, verificación de rendimiento sostenido, empaquetado final y publicación en GitHub solo bajo autorización explícita.

## Registro local — CP-P02-C3-R2 (2026-11-28)

- Export directo Google AI Studio, ZIP SHA-256 04faac37fb2ef1db20a70c1e5d391535f99d59393bdfa7fd47c69337ed40ccca, 84 archivos. Comparado con DEV-P02C3-R1. Lockfile ARM64 e iconos restaurados desde R1 por diferencias de exportación; Electron, workflows, package.json y modelos MediaPipe idénticos. Sin archivos de sincronización en dist.
- npm test 117/117, lint y desktop:build correctos. Arnés Electron local sin red correcto en Canvas2D/WebGL2; añadida comprobación local específica del alfa premultiplicado usado por R2, borde [146,180,214,255] en ambos backends y ventana intacta. MediaPipe local, recuperación CPU y refinamiento 960x540 correctos. No se probó cámara/pantallas físicas.
- Regresión de rendimiento: mismo arnés controlado, tras recuperación CPU, R1 11,6–15,9 ms por muestra de pipeline de máscara; R2 66,3–75,2 ms, repetición 66,7–79,1 ms. Medir y perfilar antes de aprobar. No equivale a FPS de captura/grabación. No se afirma calidad visual mejorada sin persona real.
- Paquete ARM64 firmado ad hoc, codesign correcto, no notarizado. app.asar SHA-256 42ef9ec686518ac1907ccb2315ff8e56ddfb73690a74300978cc10cef705635c. Paquete preparado en release/mac-arm64/Optica Studio.app. La app anterior permanece abierta; no se pudo comprobar si graba. No se reemplazó. Repositorio principal intacto, sin push/releases. CP-P03-A permanece bloqueado.


### Instalación local R2 — 20261128-095755

- Usuario confirmó que no había grabación activa y autorizó continuar. Cierre normal de C3-SYNC, respaldo del perfil y sustitución reversible en /Applications/Optica Studio.app. Firma local y SHA-256 verificados: 42ef9ec686518ac1907ccb2315ff8e56ddfb73690a74300978cc10cef705635c.
- Respaldo: ~/Documents/OpticaStudio-respaldo-perfil-R2-20261128-095755. Rollback: ~/.Trash/OpticaStudio-rollback-C3-SYNC-20261128-095755.
- Pendiente prueba física de recorte, varias capturas simultáneas, orden de capas y fluidez. No iniciar CP-P03-A ni publicar.

## CP-P02-C3-R3 — Optimización exacta del refinamiento de bordes (2026-11-28)

- El usuario confirma que el recorte R2 se ve muy bien, pero la fluidez bajó significativamente. No se declara aprobado C3. Se conserva modelo, resolución 960x540, cámara hasta 1920 px, respuesta temporal, alfa premultiplicado, descontaminación GPU y administrador múltiple R2.
- Cambio localizado en subjectMatte.ts: regiones de 48x48 activadas únicamente si contienen alfa incierto y variación suficiente para entrar en la rama guiada. Halo de 2 radios para preservar soporte de las dos etapas del filtro. Si la máscara es densa, ruta completa. Se reutilizan índices de interpolación y sumas verticales; no se altera el algoritmo YCbCr ni se reduce resolución. No se reutilizan máscaras antiguas.
- Comparación local contra implementación original R2 en 5 patrones deterministas 960x540: diferencia máxima alfa 0/255 en todos. Refinamiento solo, silueta central R2 56,1–58,4 ms vs R3 20,6–20,9 ms; silueta cerca del borde R2 56,3–58,2 vs R3 14,7–15,1 ms; máscara densa aún 64,1–71,5 ms. No es cámara real.
- Arnés Electron controlado, pipeline máscara tras recuperación CPU: R2 66,3–79,1 ms vs R3 12,2–18,3 ms; patrón uniforme, no FPS reales ni calidad de persona. WebGL2 y Canvas2D, alfa recto/premultiplicado, MediaPipe local y recuperación CPU correctos.
- 119/119 tests (2 nuevas regresiones de bordes de bloques y ausencia de alfa residual); lint, desktop:build, empaquetado ARM64 y firma ad hoc correctos. SHA-256 app.asar ca9d2808f8d3fd48096f025d77c88cb9b7187ac202501429d279739eeb3ece0e. Lockfile, Electron y CI idénticos. Sin push/release.
- Pendiente prueba física de fluidez y calidad, grabación con fuentes compartidas, diagnóstico de casos densos si persisten. No iniciar CP-P03-A hasta aceptación. Parche de sincronización local R3 preparado.


### Instalación local R3 — 20261128-101024

- Cierre normal de R2, perfil respaldado, sustitución reversible de la app y firma verificada. Instalado R3 SHA-256 ca9d2808f8d3fd48096f025d77c88cb9b7187ac202501429d279739eeb3ece0e.
- Respaldo: ~/Documents/OpticaStudio-respaldo-perfil-R3-20261128-101024. Rollback: ~/.Trash/OpticaStudio-rollback-R2-20261128-101024. Pendiente validación física.

### CP-P02-C3-R3 — Aprobación física del recorte (2026-11-28)

- El usuario confirma: «AHora si, queda aprobado el recorte.» Se acepta la calidad visual y la fluidez del recorte R3. No extender esta aprobación al resto de las funcionalidades de C3 sin confirmación expresa. Mantener algoritmo y pruebas. Pendiente validar captura múltiple, selección, profundidad y grabación; sincronizar R3 con Google AI Studio antes de CP-P03-A.

### CP-P02 — Cierre de aceptación física (2026-11-28)

- El usuario confirma que también aprueba las tres validaciones restantes: múltiples pantallas simultáneas, selección y profundidad independiente de fuentes R2, y grabación multicapa. Se suma a la aprobación física del recorte R3 y a las aprobaciones previas de C1/C2. CP-P02 queda aprobado funcional y físicamente por el usuario.
- Base aprobada: DEV-P02C3-R3, 119/119 pruebas automatizadas, app ARM64 instalada. Conservar el refinamiento de alfa R3 y todas las funciones aprobadas.
- Pendiente exclusivamente sincronización del parche R3 y de este cierre con Google AI Studio antes de comenzar CP-P03-A. No se ha iniciado CP-P03-A; sin push ni release.

## Flujo de desarrollo compartido por GitHub

- Base aprobada: CP-P02-C3-R3, 119 pruebas, validación física completa.
- Rama DEV propuesta: dev. main permanece estable; no push directo, merge ni release sin autorización.
- Un solo editor activo por checkpoint. Antes de editar, verificar HEAD remoto y traer cambios. Al terminar, ejecutar pruebas, actualizar PROJECT-MASTER.md, commit y sincronizar únicamente dev. Nunca force-push; ante divergencia comparar y reconciliar antes de continuar.
- Proteger lockfile ARM64, Electron, workflows, recursos locales, iconos y decisiones aprobadas. No versionar perfiles, medios privados, credenciales, archivos de sincronización ni compilaciones.
- CP-P03-A comienza solamente tras comprobar sincronización bidireccional con la base aprobada.

### Estado de sincronización GitHub (2026-11-28)

- Usuario autorizó publicar la rama dev en el repositorio público OpticaStudio. Base CP-P02-C3-R3 publicada en 6c12f97, main intacta en 28f38e6.
- AI Studio conserva el vínculo original a main y 31 archivos pendientes de push. No se ejecutó push desde AI Studio.
- La interfaz de GitHub sync no ofrece selector de rama. El diálogo Disconnect advierte que después solo permite sincronizar con un repositorio nuevo; se canceló. El importador Build muestra únicamente main y advierte que el código importado no se mantiene sincronizado. No se desconectó, importó ni creó otra app/repo.
- Hasta resolver esta limitación, dev es la base compartida de GitHub, pero no existe sincronización bidireccional verificada con AI Studio. No declarar sincronización completa ni iniciar CP-P03-A desde AI Studio sobre una base desactualizada. No modificar main ni usar force-push.

### Verificación de retorno AI Studio a GitHub (2026-11-28)

- **Estado de aprobación:** `CP-P02-R3` (`CP-P02-C3-R3`) está aprobado físicamente por el usuario.
- **Estado de sincronización:** Se está comprobando el retorno de cambios desde Google AI Studio hacia la rama `dev` en GitHub.
- **Próxima fase:** `CP-P03-A` todavía no se inició.


### Sincronización bidireccional verificada (2026-11-28)

- GitHub tiene dev como rama predeterminada. La aplicación original de Google AI Studio recibió R3 desde dev y resolvió 10 conflictos conservando la base aprobada. La etiqueta main de su interfaz no representa el destino real verificado.
- AI Studio generó el commit 0a21ba1 en dev con la prueba documental; la Mac lo recuperó con fast-forward. main sigue en 28f38e6 y está protegida contra escrituras durante esta configuración.
- AI Studio regeneró el lockfile, los iconos y el modo ejecutable del lanzador. Restaurados desde la base aprobada. No aceptar automáticamente esas diferencias en futuras sincronizaciones; revisar cada diff antes de instalar.
- CP-P02 cerrado. Próximo CP-P03-A: aislamiento de estado por fuente/capa, respetando el alcance del plan maestro y las 119 pruebas existentes. No se ha iniciado su implementación.

---

## 15. Registro de Implementación `CP-P03-A` — Contextos independientes de procesamiento audiovisual por fuente y capa (2026-11-29)

### 15.1 Arquitectura de Propiedad y Aislamiento (`ProcessingContextRegistry`)

- **Clave determinista de contexto (`src/engine/processingContext.ts`):**
  - Por defecto por fuente compartida: `source:<sourceId>` (superficie en `ProgramCompositor` indexada por `sourceId`).
  - Por capa independiente cuando `layer.overrideSourceProcessing === true`: `layer:<layerId>` (superficie en `ProgramCompositor` indexada por `layerId`, mediante `LayerRenderCommand.textureCacheKey` y `setProcessedLayerSurface`).
  - Modo `Legacy` aislado en contexto dedicado `'legacy:primary'` (`getLegacyCanvasProcessingContext`, `getLegacyWebglEffectsContext`, `getLegacyAiVisionContext`), garantizando cero regresiones en la ruta estable Legacy y en el arnés `tests/electron/c3-pixels.ts`.
- **Exclusión estricta de fuentes no procesables (`isEligibleForLayerProcessing`):**
  - El registro acepta **únicamente** capas cuya fuente es `'camera'` o `'video-file'` visibles en `activeScene` o en `outgoingScene` durante transiciones `fade` activas (`StudioCoordinator.getActiveCompositionScenes()`).
  - Las fuentes `'screen'`, `'window'`, `'image'`, `'color'`, `'gradient'`, `'text'`, `'microphone'`, `'system-audio'` y `'audio-file'` quedan **estrictamente excluidas** del pipeline de filtros/IA/estabilización (paso directo en `ProgramCompositor` sin contaminación de color, recorte ni estado).
  - Asimismo, las capas `'camera'` / `'video-file'` sin efectos activos (`needsLayerProcessing(...) === false`, excluyendo indicadores de detección facial que corren aparte) mantienen paso directo sin copia (`passthruRaw`) y liberan el contexto si no tienen consumidores activos.

### 15.2 Archivos Creados y Modificados

- **`src/engine/processingContext.ts`** *(nuevo)*: Implementa `ProcessingContext`, `ProcessingContextRegistry`, deduplicación por fotograma (`computeVideoFrameToken` + `rVfc` sequence) con reprocesamiento inmediato sobre vídeo en pausa ante cambios de configuración, calibración o geometría (`computeProcessingConfigSignature`), seguimiento de identidad de stream (`resolveVideoStreamIdentity`) y poda/disposal completo (`pruneUnusedContexts`, `disposeContext`, `disposeAll`).
- **`src/utils/canvasProcessor.ts`**: Encapsula el estado completo por contexto en `CanvasProcessingContextState` (lienzos `work`/`raw`/`pixel`/`blur`/`rot`/`stab`/`segSample`/`segMask`/`segFg`/`motionSample`/`effectTempCanvas`, buffers ping-pong `Float32Array` de estabilización, `prevSegMask`, `calibratedBgYCbCr`, `prevMotionBuffer`, `peakingOutImgData` y `bgImageCache` acotado por LRU a `MAX_BG_IMAGE_CACHE_ENTRIES = 16` con `pruneBackgroundImageCache` y `clearBackgroundImageCache`). Cero asignaciones `createElement('canvas')`, `Float32Array` o `createImageData` por fotograma en ruta caliente.
- **`src/utils/webglEffects.ts`**: Introduce `WebglEffectsContextState` con textura WebGL2 propia por contexto, estado aislado `failed`/`lastErrorMessage`, `recoverWebglEffectsContext`, `disposeWebglEffectsContext` (elimina la textura GPU específica sin destruir el programa compartido), `disposeWebglEffects` y redimensionado monotónico `ensurePipelineCanvasMinSize`.
- **`src/utils/aiVision.ts`**: Introduce `AiVisionContextState` con `SubjectMatte` independiente por contexto, caché geométrica y de origen aislada, lienzos scratch propios, timestamps monotónicos globales seguros para MediaPipe `runningMode: 'VIDEO'`, recuperación hacia CPU aislada por contexto (`preferCpuSegmenter`) y escalado proporcional `384 / Math.max(srcW, srcH)` en detección facial.
- **`src/utils/subjectMatte.ts`**: Conserva íntegro el algoritmo R3 (`48×48`, halo de 2 radios, resolución `960×540`, alfa premultiplicado) y añade protección no reentrante (`guidedRefineActive`) documentando el invariante síncrono de los buffers scratch compartidos.
- **`src/engine/programCompositor.ts`**: Soporta `LayerRenderCommand.textureCacheKey` para que capas duplicadas con `overrideSourceProcessing: true` mantengan texturas GPU independientes en `Webgl2CompositorBackend`, cachea `WebGLUniformLocation` y matrices preasignadas en el compositor, añade `getProcessedLayerSurfaceKeys()`, `pruneProcessedLayerSurfaces()` y `getRequiredTextureCacheKeySet()`.
- **`src/engine/sceneEngine.ts`**: Fusión profunda de sub-objetos en `updateLayerProcessing` y nuevas operaciones puras `setLayerOverrideProcessing` y `updateSourceSharedProcessing`.
- **`src/engine/studioCoordinator.ts` y `src/hooks/useStudioEngine.ts`**: Exponen `getActiveCompositionScenes`, `setProcessedLayerSurface`, `pruneProcessedLayerSurfaces`, `updateSourceSharedProcessing`, `updateSceneLayerProcessing`, `setSceneLayerOverrideProcessing` y bus de eventos `ProcessingInvalidationEvent` (`source-stream-changed`, `layer-override-disabled`, `layer-removed`, `source-removed`, `project-reset`, `disposed`) sin detener pistas activas ni recrear `ProgramCanvas`.
- **`src/App.tsx`**: Sustituye el puente mono-cámara (`getActiveCameraVideoElement` + `setProcessedCameraSurface` + `processedCameraCanvasRef`) en el loop de renderizado por `ProcessingContextRegistry`, enrutando las acciones de Filtros/Efectos/Ajustes/Enfoque/Estabilización/Fondo/Calibración hacia el objetivo activo (`layer.processing` si `overrideSourceProcessing`, o `source.sharedProcessing`), respetando `requestVideoFrameCallback` y limpiando contextos/cachés al desmontar o volver a Legacy.
- **`tests/processingContext.test.ts`** *(nuevo)*: 8 pruebas deterministas de aislamiento multi-cámara/`video-file`, alternancia de `SubjectMatte` + `refineGuidedAlpha` R3, capas duplicadas compartidas vs `overrideSourceProcessing`, aislamiento y recuperación de fallos AI/WebGL2, exclusión de `screen`/`window`/gráficos/audio, reprocesamiento inmediato sobre vídeo en pausa, poda/disposal LRU `<= 16` y estabilidad de `ProgramCanvas`/pistas vivas en `StudioCoordinator`.

### 15.3 Justificación del Invariante de Buffers Scratch R3 (`subjectMatte.ts`)

- Los buffers scratch de módulo en `refineGuidedAlpha` (`subjectMatte.ts`) son seguros entre contextos múltiples porque:
  1. Su ejecución es **100 % síncrona y no reentrante** dentro de la llamada a `refineGuidedAlpha` (blindada en tiempo de ejecución mediante `guidedRefineActive`).
  2. La salida se escribe íntegramente en el parámetro `out` propiedad del invocador antes de retornar; no queda ningún dato retenido en estado global entre invocaciones.
  3. Las sumas prefijas acumuladas sobre los tiles se reinician en cada pasada y las tablas LUT (`gTileX`, `gTileY`, etc.) dependen exclusivamente de las dimensiones de máscara.
  4. El estado temporal inter-fotograma (`SubjectMatte`: alfa previo, respuesta de movimiento y firma geométrica/origen) reside por completo dentro de cada `AiVisionContextState` aislado.

### 15.4 Resultados de Verificación (`CP-P03-A`)

- `npm test` (`tsx --test tests/*.test.ts`): **127/127 pruebas superadas** (`119` previas de `CP-P02` + `8` nuevas de `CP-P03-A` en `tests/processingContext.test.ts` mediante adaptadores simulados en Node.js).
- `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
- `npm run build` y `node scripts/build-electron.mjs`: compilación Web + Electron (`dist/`, `dist-electron/`) correcta, sin modificar archivos protegidos (`electron/*`, `package-lock.json`, `build-resources/icon.*`, `.github/workflows/*`, `/public/mediapipe/*`) y sin archivos `*sync*` en `public/` ni en `dist/`.
- *Alcance honesto:* la ejecución en Linux valida contratos de arquitectura, aislamiento, memoria y lógica con adaptadores simulados; la validación física con hardware real en macOS ARM64 queda pendiente antes de cerrar `CP-P03-A`.

### 15.5 Alcance Pendiente para Futuros Checkpoints y Criterios de Validación Física macOS ARM64

- **Pendiente intencionadamente fuera de `CP-P03-A`:**
  - `CP-P03-B..E`: unificación de modos de fusión (`screen`/`multiply`/`overlay`) en `Webgl2CompositorBackend`, optimización de `StaticGraphicRasterCache`, eliminación de la copia 2D adicional en `CameraViewport` (presentación directa 1:1 WebGL2) y perfilado sostenido 1080p/4K Apple Silicon.
  - `CP-P04`: consola de audio multipista Web Audio y sincronización A/V.
  - `CP-P05` y posteriores: grabación incremental a disco por IPC en Electron macOS y productividad de estudio.
- **Criterios de validación física en macOS ARM64 (Apple Silicon / ANGLE Metal):**
  1. Dos cámaras físicas simultáneas (p. ej. FaceTime HD + Continuity Camera) o cámara + `video-file` con LUTs, estabilización y recorte transparente `'transparent'` independientes, sin contaminación de máscaras ni parpadeo de `SubjectMatte`.
  2. Escena `ai-tutorial-pip` (`Presentador Flotante` con recorte transparente y `overrideSourceProcessing: true`) + transición `fade` hacia `Cámara Principal` sin recorte (`overrideSourceProcessing: false`) usando la misma cámara física sin cortes ni recreación de pistas.
  3. Capa `window`/`screen` bajo el presentador recortado con pixelado 0 % por filtros de cámara ni halos alrededor del cabello/manos, manteniendo fluidez estable y memoria GPU acotada tras cambios repetidos de escena.

### Política permanente de organización y conservación (2026-11-28)

Aprobada expresamente por el usuario y aplicada al proyecto. Las reglas operativas están en AGENTS.md y son obligatorias para ambos asistentes.
- Un único DEV activo: OpticaStudio-DEV-SHARED, rama dev; main permanece estable. Historial mediante Git.
- Un único respaldo anterior del perfil en Application Support/OpticaStudio-Backups/Perfil-anterior; ninguna copia suelta en Documentos. Perfil activo y galería intactos. Una sola app instalada.
- Limpiar temporales al cerrar cada checkpoint; no duplicar dependencias, compilaciones ni directorios de desarrollo. Preservar código no consolidado y evidencia relevante, no borrar datos personales ni vaciar Papelera.
- Limpieza ejecutada: 6 directorios DEV históricos retirados; 5.326.072 KiB de dependencias y compilaciones regenerables eliminados de esas copias, fuentes históricas conservadas reversiblemente en Papelera. 7 ZIP/parches obsoletos y logs redundantes trasladados a Papelera. Tamaño contabilizado, no equivale necesariamente a espacio físico liberado en APFS.
- R3 instalada intacta (SHA-256 ca9d2808f8d3fd48096f025d77c88cb9b7187ac202501429d279739eeb3ece0e).
- CP-P03-A: Google AI Studio interrumpido por cuota después de editar subjectMatte.ts, webglEffects.ts, aiVision.ts y canvasProcessor.ts. Registro histórico: AI Studio completó posteriormente la implementación el 29/11; ver sección 15 y verificación local.


### Validación e instalación local CP-P03-A — 2026-11-29

- Implementación recuperada directamente de AI Studio por GitHub dev, commit 094c126; se resolvió el conflicto de PROJECT-MASTER conservando el informe técnico y restaurando la política permanente de organización. AGENTS.md conservado.
- Lockfile ARM64 y permiso ejecutable del lanzador restaurados de 71d9fe6; Electron, iconos, workflows, package.json y modelos locales sin cambios de contenido respecto a la base.
- Mac ARM64: 127/127 tests, lint, desktop:build y arnés Electron C3 correctos. Canvas2D/WebGL2 alfa premultiplicado, borde [146,180,214,255], ventana intacta, MediaPipe local y recuperación CPU. Refinamiento 960x540, pipeline de máscara 10,5–12,1 ms en patrón controlado (no FPS reales ni prueba física de múltiples cámaras).
- Paquete nativo ARM64 firmado ad hoc y codesign verificado, sin notarización. Instalado y arrancado: app.asar SHA-256 25c0844e32da59a1db85b5d9acbc49b747c400415907b6925d5f0c441809a82a. R3 anterior conservada en Application Support/OpticaStudio-Backups/Aplicacion-anterior.app.
- Perfil anterior conservado y Perfil-temporal creado antes de instalación; rotar a único Perfil-anterior tras confirmación de preferencias/galería y funcionamiento. No se tocaron datos activos. Compilaciones dist, dist-electron y release retiradas después de instalación; node_modules reutilizado en único DEV.
- Pendiente aprobación física CP-P03-A (cámara + archivo o dos cámaras, overrides, transiciones, recorte R3, grabación, preferencias y galería). No iniciar B ni publicar release. main intacta.

### Cierre físico CP-P03-A — 2026-11-29

- Usuario aprobó expresamente las siete pruebas: recorte R3, cámara y vídeo, filtros independientes por fuente, transiciones, pantallas compartidas, grabación multicapa y persistencia de preferencias/galería. CP-P03-A cerrado.
- Respaldo temporal anterior a A rotado a Perfil-anterior; respaldo más antiguo retirado reversiblemente a Papelera. Se conserva una app de rollback R3 fuera de /Applications. No se tocaron datos activos.
- Base para B: commit 37f2e70, 127 pruebas y app ARM64 instalada con SHA-256 25c0844e32da59a1db85b5d9acbc49b747c400415907b6925d5f0c441809a82a.
- Observación pendiente: exponer/verificar control explícito de procesamiento compartido versus independiente por capa en UI; API ya existente, no se afirma que el usuario probó dicho control. Resolver como ajuste acotado de integración en B sin rediseño.
- Siguiente CP-P03-B: optimización GPU y presentación, equivalencia de blend modes y cachés; delimitar trabajo verificable sin iniciar C–E ni P04. Cada entrega incluirá checklist físico con rutas reales, instrucciones y resultado esperado.

---

## 16. CP-P03-B — Motor GPU: composición equivalente, cachés y presentación directa (2026-11-29)

Implementado sobre la base consolidada `javiergz28/OpticaStudio` rama `dev` (commit `c0a3dea03fbc6966e53f61ddf0d7b4ae0fd8cc47`), preservando íntegramente `CP-P02-C3-R3` (`48×48`, halo de 2 radios, `960×540`, alfa premultiplicado) y `CP-P03-A` (`ProcessingContextRegistry`).

### 16.1 Equivalencia de Blend Modes GPU/Canvas2D y Ping-Pong FBO Seguro (`src/engine/programCompositor.ts`)

- **Semántica W3C Compositing & Blending Level 1 (`compositeBlendPixel` + `COMPOSITOR_FRAG_SRC`):**
  - Unifica `normal`, `screen`, `multiply` y `overlay` entre `Canvas2dCompositorBackend` y `Webgl2CompositorBackend`, recuperando `Cb` desde el backdrop premultiplicado y aplicando la fórmula Porter-Duff exacta `(1 - αb)·(Cs·αs) + (1 - αs)·(Cb·αb) + (αs·αb)·B(Cb, Cs)` con alfa compuesto `αo = αs + αb·(1 - αs)` y salida premultiplicada en el FBO intermedio.
  - Corrige además la composición de borde sobre contenido en alfa recto (`combinedA` / `straightRgb`) cuando una capa con máscara redondeada/squircle/círculo/elipse mezcla relleno y contorno.
- **Ruta rápida y gestión segura de FBOs:**
  - Si todas las capas visibles usan `blendMode === 'normal'`, `Webgl2CompositorBackend` dibuja directamente en el framebuffer destino (`null` o `fboA`/`fboB` durante transiciones `fade`) con `gl.clearColor(br*ba, bg*ba, bb*ba, ba)` sin asignar `blendFbo0`/`blendFbo1` ni añadir blits extra.
  - Si al menos una capa usa `screen`, `multiply` u `overlay`, asigna perezosamente dos framebuffers reutilizables (`blendFbo0`, `blendFbo1`), copia el backdrop actual mediante `copyProgram` antes de componer sombra/contenido con `gl.disable(gl.BLEND)` y muestrea siempre el FBO opuesto (`TEXTURE1`), des-enlazando `TEXTURE0` y `TEXTURE1` al cerrar cada blit/pase para impedir feedback loops en drivers ANGLE/Metal — incluso cuando una capa posterior dibuja color sólido sin tocar `TEXTURE0`.
  - Cero llamadas a `readPixels`, `getImageData` o copias CPU en la ruta caliente GPU. `blendFbo0`, `blendFbo1` y `copyProgram` se liberan en `releaseFbos()` y `dispose()`.

### 16.2 Optimización de `StaticGraphicRasterCache` y Firmas de Fotograma (`src/engine/programCompositor.ts`)

- Elimina `JSON.stringify` tanto de `StaticGraphicRasterCache` (`buildGraphicContentSignature`) como de `ProgramCompositor.computeFrameSignature` (en la ruta activa de capa y comprobación de disponibilidad).
- Indexa entradas rasterizadas de `color`, `gradient` y `text` por clave compuesta `${resourceKey}@${w}x${h}` (y texturas WebGL2 por `${baseKey}@${rw}x${rh}` conservando `baseKey` para podar en `pruneUnusedSources`), permitiendo reutilizar el mismo recurso compartido a múltiples resoluciones sin thrashing.
- Aplica límite LRU acotado (`MAX_STATIC_GRAPHIC_CACHE_ENTRIES = 64`), libera memoria poniendo `canvas.width = canvas.height = 0` al evictar, podar o limpiar (`clear()`), e invalida tanto caché CPU como texturas GPU al restaurar contexto WebGL (`webglcontextrestored`).

### 16.3 Presentación Directa de `ProgramCanvas` en `CameraViewport` (`src/components/CameraViewport.tsx` y `src/App.tsx`)

- `CameraViewport` monta directamente la superficie `studioEngine.getProgramCanvas()` dentro de `div[data-testid="program-canvas-host"]` cuando `studioLayerEditor.enabled && studioProgramCanvas && !frozen`, ocultando el lienzo `Legacy` mediante clase CSS sin desmontar `CameraViewport` ni reiniciar hardware al cambiar de pestaña/galería o al reemplazar backend WebGL2/Canvas2D.
- Elimina de `App.tsx` la copia 2D por fotograma a resolución completa (`ctx.drawImage(progCanvas, ...)`).
- Conserva intactos:
  - **Congelar cuadro (`F`):** al activar `frozen` en modo Studio realiza una única captura instantánea sobre `canvasRef` y muestra el cuadro congelado mientras el bucle detiene actualización en vivo.
  - **Histograma RGB:** en modo Studio muestrea `progCanvas` en un lienzo scratch `160×90` a ~8 Hz en lugar de copiar 1080p/4K cada fotograma.
  - **Detección de movimiento, escáner QR/Barras, Focus Peaking y Cuentagotas:** leen de la superficie de salida activa (`activeOutputCanvas`), usando un único scratch `1×1` para muestreo puntual bajo clic cuando la superficie WebGL2 no expone contexto `2d` (cero readback en ruta caliente).
  - **Captura de foto, Cabina, Ráfaga, Timelapse, Grabación y PiP flotante:** ya consumían directamente `getOutputCaptureCanvas()` (`ProgramCanvas`).

### 16.4 Control Explícito de Procesamiento Compartido vs Independiente por Capa (`src/components/SidebarControls.tsx`)

- Resuelve la observación abierta al cierre de `CP-P03-A`:
  - En el inspector de capa de **Estudio → Óptica**, cuando la capa seleccionada es `camera` o `video-file`, se muestra el selector segmentado **Procesamiento visual (filtros e IA)** con las opciones **Fuente (compartido)** y **Capa (independiente)** (`onSetLayerOverrideProcessing`), respetando el estado `locked` de la capa y excluyendo explícitamente fuentes no procesables (`screen`, `window`, `image`, gráficos y audio) con mensaje informativo correcto.
  - En la pestaña superior **Filtros**, se añade una cabecera contextual visible que indica si los filtros, efectos y recorte IA se aplican sobre **Capa independiente** o **Fuente compartida**, con acceso directo **Hacer independiente / Usar fuente compartida** (respetando capas bloqueadas) o aviso claro si la capa seleccionada no admite filtros/IA.

### 16.5 Archivos Modificados y Verificación (`CP-P03-B`)

- **Modificados:** `src/engine/programCompositor.ts`, `src/components/CameraViewport.tsx`, `src/components/SidebarControls.tsx`, `src/App.tsx`, `tests/programCompositor.test.ts`, `tests/processingContext.test.ts`, `tests/electron/c3-pixels.ts`, `PROJECT-MASTER.md`.
- **Verificación ejecutada en entorno Linux (sandbox):**
  - `npm test` (`tsx --test tests/*.test.ts`): **131/131 pruebas superadas** (`127` base de `CP-P03-A` + `3` pruebas en `tests/programCompositor.test.ts` de aritmética W3C, ping-pong WebGL2 sin feedback loops/fade y `StaticGraphicRasterCache`/firmas sin `JSON.stringify` + `1` prueba en `tests/processingContext.test.ts` de alternancia `overrideSourceProcessing` con preservación de `ProgramCanvas` y pistas vivas). Nota: pruebas unitarias en Node usan contextos WebGL2/Canvas2D simulados.
  - `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
  - `npm run build` y `node scripts/build-electron.mjs`: compilación Web (`dist/`) y Electron (`dist-electron/`) correcta.
  - Empaquetado con `esbuild` de `tests/electron/c3-pixels.ts`: correcto (`435,220` bytes), incluyendo las pruebas originales C3 y la nueva suite de equivalencia de píxeles Canvas2D vs WebGL2 (`normal`, `screen`, `multiply`, `overlay`, fondo opaco y `rgba(0,0,0,0)`, alfa parcial, opacidad `0.8`, máscara redondeada con borde `2px` y transición `fade`).
  - **Pendiente de ejecución física en macOS ARM64:** la ejecución de `npx electron tests/electron/c3-runner.cjs` no pudo correr en este contenedor Linux porque falta la librería gráfica `libgtk-3.so.0` y GPU Metal/ANGLE real.
  - Archivos protegidos sin cambios (`package-lock.json` SHA-256 `4a18b3173af07dc1347e0ae89defc004537465e6b50fe07574a16e0e16807bb0`, `build-resources/icon.icns` `1d44fdcc29cd031a91e4ca5cc86e4a350a9661d08393528ce0c3dd232e60ec73`, `build-resources/icon.png` `9d7b65e01da51627706a8ba76203df569b8859db4f281b496e81374299517b1b`, `electron/*`, `.github/workflows/*`, `public/mediapipe/*`); sin archivos `*sync*` ni `*Test*` en `public/` o `dist/`.
- **Limitaciones honestas y alcance UI:**
  - El motor y las pruebas ya implementan y verifican `normal`, `screen`, `multiply` y `overlay` en WebGL2 y Canvas2D, pero la sección de estilo de capa en `SidebarControls.tsx` **todavía no incluye un selector visual de modo de fusión (`blendMode`)**; por tanto, las pruebas visuales de usuario cubren la composición directa actual y la verificación pixel-a-pixel de los blend modes se ejecuta mediante el arnés Chromium `tests/electron/c3-runner.cjs`.
  - Siguen intencionadamente fuera de este checkpoint: `CP-P03-C..E`, `CP-P04` y `CP-P05`.

### 16.6 Checklist de Aceptación Física macOS ARM64 (`CP-P03-B`)

1. **Verificación técnica automatizada y píxeles Chromium/ANGLE Metal**
   - Ruta: Terminal en `~/Documents/GitHub/OpticaStudio-DEV-SHARED` (antes de empaquetar/instalar):
     - Ejecutar `npm test`, `npm run lint`, `npm run desktop:build` y `npx electron tests/electron/c3-runner.cjs`.
   - Resultado esperado: **131/131** pruebas Node superadas, `0` errores TypeScript, compilación ARM64 correcta y salida `C3 ELECTRON PASS` en consola mostrando paridad Canvas2D vs WebGL2 (`cpP03BBlendParity`) junto a todos los checks C3 R3 (`960×540`, borde premultiplicado, recorte MediaPipe local y recuperación CPU).
2. **Presentación directa GPU en visor sin regresiones de modos ni galería**
   - Ruta: Barra superior (`Estudio`) → Panel izquierdo (**Estudio** activo / `Studio Engine activo`) → cambiar entre pestañas **Estudio**, **Filtros**, **Cabina**, **Grabación**, **Galería** y volver a **Estudio**; pulsar **Congelar cuadro** (icono en barra inferior del visor o tecla `F`) y volver a pulsar para reanudar; activar **Modo Cine** (icono en barra superior o tecla `C`).
   - Resultado esperado: video en vivo nítido sin parpadeos ni reinicio de cámara al navegar o volver desde **Galería**; el cuadro congelado muestra el fotograma exacto compuesto en Studio y al reanudar continúa fluido.
3. **Histograma RGB, Cuentagotas y Focus Peaking sobre presentación directa**
   - Ruta: Barra superior **Estudio** → subpestaña derecha **Utilidades** → activar **Mostrar histograma RGB**; activar **Cuentagotas** y hacer clic sobre un área de color del visor; subpestaña **Óptica** → **Enfoque y Área** → activar **Focus Peaking (Resalte nítido)**.
   - Resultado esperado: el histograma muestra barras RGB en tiempo real sin tirones; el cuentagotas devuelve color hex/RGB real del fotograma mostrado en el visor; el focus peaking resalta bordes nítidos sin bloquear la imagen.
4. **Control explícito Fuente (compartido) vs Capa (independiente) en UI**
   - Ruta: Panel izquierdo → **Escenas** (verificar una escena con cámara en `Presentador Flotante` y otra escena con la misma cámara en `Cámara Principal`) → seleccionar la capa de cámara en **Capas** o en el selector `Seleccionar capa visual a editar` bajo **Estudio → Óptica** → localizar **Procesamiento visual (filtros e IA)** (`Fuente (compartido)` / `Capa (independiente)`) → abrir pestaña superior **Filtros** y alternar filtro o recorte **Fondo transparente** usando el botón **Hacer independiente** / **Usar fuente compartida** de la cabecera contextual.
   - Resultado esperado: cuando está en **Capa (independiente)**, el filtro y el recorte R3 aplican solo a esa escena sin alterar la otra escena; al cambiar a **Fuente (compartido)** hereda el procesamiento común sin cortar pistas ni parpadear. Al seleccionar una fuente de pantalla/ventana/imagen/texto, aparece el aviso de resolución original y no se muestran opciones de IA/filtros para esa capa.
5. **Capturas y grabación continua con motor optimizado**
   - Ruta: Visor inferior **Foto**, pestaña **Cabina**, pestaña **Grabación** (`Iniciar grabación` breve de 5–10 s sobre escena compuesta con texto/degradado + cámara recortada) y revisión en **Galería**.
   - Resultado esperado: capturas, cabina y vídeo grabado coinciden exactamente con el visor principal y se guardan en **Galería** sin degradación de calidad ni desincronización perceptible.


### Validación e instalación local CP-P03-B — 2026-11-29

- Recuperado desde AI Studio por dev, commit b12e6c3. Lockfile y permiso ejecutable restaurados de c0a3dea. Electron, CI, modelos locales, iconos y AGENTS.md intactos.
- Las 131 pruebas Node, lint y desktop:build pasaron. Primera ejecución de Electron real detectó diferencia multiply con fondo parcial: Canvas2D [24,29,31,255], WebGL2 [108,67,50,255]. No se instaló ese resultado.
- Corrección local: Canvas2D conserva alfa de fondo en scratch reutilizado cuando existen mezclas no normales sobre fondo no opaco; aplana sobre negro al entregar ProgramCanvas opaco. Fade interpola los colores premultiplicados con pesos 1-t/t y suma, coherente con shader. No se alteran algoritmos R3 ni ruta rápida normal.
- Reejecutado arnés Electron completo: PASS, equivalencia de normal/screen/multiply/overlay, alfa parcial, fondo opaco, muestras de borde y fade. Diferencia máxima observada en muestras 1/255 por canal. Recorte R3 y recuperación CPU correctos; máscara 960x540, tiempos controlados 12,3–19,6 ms, no FPS reales. Repetidos 131/131 tests, lint y desktop:build tras corrección.
- Paquete ARM64 firmado ad hoc, sin notarización; codesign verificado. Instalado y abierto SHA-256 4faf42b367a3b005491e120c87787df0398557f39bc1a449a9e7eeeb88a7e839. A anterior como rollback único; R3 rollback trasladado reversiblemente a Papelera. Perfil-temporal conservado hasta aprobar preferencias y galería. Un DEV, una app instalada, compilaciones dist/dist-electron/release limpiadas.
- Pendiente aceptación física B: presentación directa, congelación/cine, histograma/cuentagotas/focus peaking, selector fuente/capa, recorte, escenas, capturas, grabación y persistencia. Blend modes comprobados técnicamente; no hay selector visual de blendMode, queda por definir. CP-P03-C no iniciado.

### Corrección de política de instalación única — 2026-11-29

- Usuario solicitó eliminar la segunda instalación detectada en macOS. Eliminada la copia regenerable de CP-P03-A (Aplicacion-anterior.app, 292 MiB de tamaño aparente) en Application Support. Se verificó SHA-256 de B instalada y firma antes de retirar A.
- En adelante no conservar bundles .app de rollback fuera de /Applications; recuperación de versiones mediante Git (A: c0a3dea) y compilación en el único DEV. Se mantiene respaldo de datos del perfil, con rotación tras aceptación física de B.
- No se modificó el perfil activo ni se vació Papelera. CP-P03-B sigue pendiente de aprobación física.

### Incidencia de validación física CP-P03-B — 2026-11-29

- Usuario reportó error y zoom que no pudo restablecer. Diagnóstico: PID 88095 iniciado a las 12:12 desde Application Support/OpticaStudio-Backups/Aplicacion-anterior.app (A), con helpers vivos incluso después de eliminar el bundle anterior. B sigue instalada en /Applications con SHA-256 4faf42b367a3b005491e120c87787df0398557f39bc1a449a9e7eeeb88a7e839. No se puede atribuir la incidencia a B todavía.
- No hay informe de crash reciente de Óptica Studio; logs macOS muestran incidencias XPC/TCC no concluyentes. Accesibilidad de System Events denegada, no se puede verificar grabación activa ni mensaje exacto. Solicitar cierre normal de instancia vieja y abrir desde /Applications, verificar PID/ruta antes de repetir prueba.
- Separar zoom digital de cámara (visor, botón 1.0×) de zoom interno de capa (Estudio/Óptica, Centrar encuadre); si persiste, reproducir sobre B y corregir antes de C. No restablecer perfil completo ni modificar producción.
- Se añadió a AGENTS.md la comprobación de ruta de proceso principal y helpers antes y después de cada sustitución. B pendiente de aceptación física.

### Reinstalación limpia CP-P03-B — 2026-11-29

- AI Studio recibió por pull la base dev de598e8 y confirmó sincronización; fuente funcional idéntica a 25112f1 (B con corrección de alfa). Recompilado en el único DEV, 131/131 pruebas, lint, desktop:build y C3 ELECTRON PASS. Paquete ARM64 firmado ad hoc verificado, SHA-256 4faf42b367a3b005491e120c87787df0398557f39bc1a449a9e7eeeb88a7e839, idéntico al paquete B corregido.
- No había procesos anteriores antes de instalar. Sustitución transaccional y arranque explícito desde /Applications/Optica Studio.app; se verificó ruta de proceso principal y auxiliares, sin procesos de versiones anteriores. Eliminados bundle sustituido y directorios regenerables dist/dist-electron/release. Una sola app encontrada en Aplicaciones, Application Support de respaldos, Aplicaciones del usuario y Descargas. Papelera no accesible desde DC, no se certifica su contenido ni se vacía.
- Perfil, galería y respaldos de datos conservados. El error/zoom aún requiere reproducción en B correcta; no se afirma reparación de una incidencia no reproducida. CP-P03-B pendiente de aprobación física.

### Confirmación de recuperación CP-P03-B

- El usuario confirmó expresamente las tres pruebas de la reinstalación: restablecimiento del zoom digital, centrado del encuadre de capa y estabilidad al alternar Estudio/Filtros/Galería. La incidencia reportada no se reprodujo en estas pruebas de B reinstalada; no se atribuye una causa de código no demostrada.
- CP-P03-B conserva su validación técnica ARM64 (131/131 y C3 ELECTRON PASS). La aceptación física completa de las siete pruebas de B sigue pendiente de confirmación explícita; no iniciar C ni rotar el respaldo temporal del perfil hasta obtenerla.

### Aprobación física CP-P03-B e incidencia adicional de cámara — 2026-11-29

- El usuario aprobó todas las pruebas físicas de B, incluidas las seis pendientes, y las tres pruebas de recuperación. Se preserva la base funcional 25112f1, 131/131 pruebas y arnés Electron.
- Respaldo rotado a Perfil-anterior único, anterior trasladado reversiblemente a Papelera.
- Nueva incidencia: iPhone no aparece o no cambia en selector de cámara. system_profiler SPCameraDataType detecta FaceTime HD e iPhone. App.refreshDevices solo se ejecuta puntualmente; falta escucha devicechange en App y refresco fiable tras permiso Studio. CameraViewport.onSelectVideoDevice llama a startCameraStream Legacy incluso en Studio; SidebarControls cambia selectedVideoId pero no la fuente real en Studio. No se ha probado aún getUserMedia del iPhone en Electron real; no atribuir toda la incidencia a un único motivo.
- CP-P03-B1 correctivo antes de C: descubrimiento de cámaras reales, selección y reemplazo seguro de fuente camera en Studio, preservación de escenas/identidad/audio, actualización al conectar/desconectar, verificación física Mac/iPhone. Revisar compatibilidad nativa Continuity Camera y necesidad de NSCameraUseContinuityCameraDeviceType sin cambiar permisos indiscriminadamente. Sin rediseño ni implementación C.

---

## 17. `CP-P03-B1` — Correctivo de descubrimiento, selección y cambio seguro de cámaras (2026-11-30)

### 17.1 Diagnóstico de código y auditoría de empaquetado Electron/macOS (solo lectura)

- **Causas raíz confirmadas en aplicación React/Studio Engine:**
  1. `App.refreshDevices()` se invocaba solo de forma puntual, sin listener `devicechange` activo ni refresco automático tras la concesión de permisos en Studio Engine, dejando desactualizado el catálogo cuando se conectaba/desconectaba un dispositivo (p. ej. iPhone vía Continuity Camera o cámara USB).
  2. `CameraViewport.onSelectVideoDevice` llamaba al flujo Legacy `startCameraStream(id)` incluso con Studio Engine activo, ignorando la fuente `camera` del proyecto y arriesgando capturas duplicadas o pérdida de coherencia con la escena.
  3. `SidebarControls` solo modificaba `selectedVideoId` en el estado UI de Legacy sin disparar un cambio transaccional sobre la fuente real del motor en Studio.
  4. El estado visual de cámara en `TopBar`, barra inferior de `CameraViewport` y `SidebarControls` no reflejaba de forma unificada el `deviceId` y `track.label` efectivos de la fuente `camera` seleccionada o primaria en Studio.
  5. En `ProgramCompositor.syncSourcesAndRuntime` y `StudioCoordinator`, la desconexión transitoria (`videoElement: null`) no debe borrar `lastAvailableFrames` cuando la política es `last-frame`, mientras que el reemplazo efectivo de cámara (`reconnected` o cambio a un nuevo `videoElement` real) sí debe purgar por completo `lastAvailableFrames` y `processedSurfaces` para no arrastrar fotogramas de la cámara anterior.
- **Auditoría de empaquetado y permisos macOS (verificación de solo lectura sin modificar archivos protegidos):**
  - `electron-builder.yml` (`mac.extendInfo`) declara actualmente `CFBundleDisplayName`, `NSCameraUsageDescription`, `NSMicrophoneUsageDescription` y `NSScreenCaptureUsageDescription`, **sin** incluir la clave `NSCameraUseContinuityCameraDeviceType`.
  - `build-resources/entitlements.mac.plist` mantiene habilitados `com.apple.security.device.camera` y `com.apple.security.device.audio-input`.
  - `electron/main.ts` solicita acceso vía `systemPreferences.askForMediaAccess` para `'camera'` y `'microphone'` sin filtrar dispositivos en el proceso principal.
  - **Pendiente de comprobación física en macOS + Electron ARM64:** verificar en DevTools del paquete real si Chromium/Electron enumera el iPhone Continuity en `navigator.mediaDevices.enumerateDevices()` con la configuración actual de `Info.plist` o si requiere añadir `NSCameraUseContinuityCameraDeviceType = true` en un ajuste específico de empaquetado. Por alcance de este checkpoint no se alteraron `electron-builder.yml`, `entitlements.mac.plist`, `electron/main.ts` ni los scripts/iconos.

### 17.2 Implementación técnica (`CP-P03-B1`)

1. **Catálogo real, secuenciador anti-carreras y resolución de objetivo Studio (`src/engine/deviceCatalog.ts`):**
   - `normalizeDeviceCatalog`: deduplica por `deviceId` (solo dispositivos reales enumerados por `mediaDevices`, sin nombres inventados ni entradas sintéticas; asigna `Cámara N` / `Micrófono N` únicamente cuando el navegador devuelve `label` vacío previo al permiso).
   - `DeviceRefreshSequencer`: descarta resultados de `enumerateDevices()` obsoletos ante ráfagas de `devicechange` o refrescos simultáneos al abrir selectores.
   - `resolveStudioCameraTarget` y `resolveEffectiveStudioCameraState`: determinan la fuente `camera` objetivo en Studio (priorizando capa seleccionada si es `camera`, luego otra `camera` en escena activa y finalmente la primera `camera` del proyecto) y derivan `deviceId`, `label` real (`activeTrackLabel` / dispositivo real coincidente), estado (`idle | starting | live | error`) y error real a partir del runtime.
2. **Adquisición exacta, cambio transaccional y eventos de dispositivos en `SourceManager` (`src/engine/sourceManager.ts`):**
   - Nuevo evento `'devices-changed'` emitido tras enumeración/solicitud de permiso o cambios de catálogo.
   - `acquireCameraStream` valida `deviceId` con constraint `{ exact: deviceId }` cuando se solicita dispositivo específico; si `getSettings().deviceId` no coincide (y existe mismatch real), rechaza y detiene las pistas candidatas sin sustituir la cámara activa.
   - Nuevo método `switchCameraDevice(sourceId, options)`: bloquea si la operación no aplica (o si hay grabación en coordinador), adquiere primero el nuevo stream con rollback íntegro de la fuente previa ante error/cancelación, actualiza `deviceId`/`preferredFps`/`label` efectivos (`activeTrackLabel` y `effectiveSettings`), conserva `sourceId`, `consumerIds`, `referenceCount` y capas asociadas, detiene las pistas anteriores únicamente tras confirmar el nuevo stream y emite `'reconnected'`.
3. **Coordinación, cachés e invalidación segura (`src/engine/studioCoordinator.ts`, `src/engine/programCompositor.ts`, `src/hooks/useStudioEngine.ts`):**
   - `StudioCoordinator.switchCameraSourceDevice(sourceId, deviceId, labelHint)` bloquea con motivo explícito cuando `recordingLocked === true`, ejecuta el swap transaccional en `SourceManager`, re-sincroniza `ProgramCompositor` preservando `ProgramCanvas`, escena, capas, transformaciones, filtros, overrides y fuentes de audio, y deja que la suscripción de `reconnected` emita una única invalidación `source-stream-changed` hacia contextos de procesamiento e invalidación completa de `lastAvailableFrames`/`processedSurfaces` para el nuevo stream.
   - En `ProgramCompositor.invalidateSourceFrameCache(sourceId, { preserveLastAvailableFrame })`, las desconexiones transitorias conservan `lastAvailableFrames` para la política `last-frame`, mientras que una reconexión o cambio de cámara purga tanto `processedSurfaces` como `lastAvailableFrames`.
   - `StudioCoordinator.subscribeDevicesChanged` y `diagnosticsSnapshot` (`activeDeviceId`, `activeTrackLabel`) propagan cambios y estado efectivo al hook `useStudioEngine`.
4. **Integración completa en UI y modo Legacy transaccional (`src/App.tsx`, `src/components/CameraViewport.tsx`, `src/components/SidebarControls.tsx`, `src/components/LeftStudioPanel.tsx`):**
   - `App.tsx`: reemplaza `'FaceTime HD'` inicial por `'Sin cámara'`; agrega escucha global `navigator.mediaDevices` (`devicechange`) + suscripción `studioEngine.subscribeDevicesChanged` con limpieza segura al desmontar y secuenciador `DeviceRefreshSequencer`; implementa `handleSelectVideoDevice` (bloqueo durante grabación, enrutamiento a `studioEngine.switchCameraSourceDevice` en modo Studio sin disparar `startCameraStream` Legacy, refresco tras cambio/permiso y feedback con etiqueta real); hace transaccional `startCameraStream` en Legacy (captura nueva primero, conserva la anterior en fallo/rollback, detiene pistas previas solo tras `play()`).
   - `CameraViewport.tsx`: selector en barra inferior con refresco al abrir, botón explícito **Actualizar cámaras conectadas** (`RefreshCw`), indicación visual de cámara activa real y respeto de `isRecording` / estado deshabilitado honesto si no existe `camera` disponible.
   - `SidebarControls.tsx`: en **Estudio → Óptica → Cámara física**, añade botón **Actualizar lista de cámaras**, refresco al enfocar el selector, soporte directo de cambio transaccional en Studio y filtro actualizado para **Doble Cámara Simultánea**.
   - `LeftStudioPanel.tsx`: en **+ Añadir fuente real a la escena → Cámara / Micrófono**, escucha `devicechange` y añade botón **Actualizar** para detectar el iPhone recién conectado antes de añadir una segunda capa de cámara simultánea.

### 17.3 Archivos modificados y verificación (`CP-P03-B1`)

- **Creados/Modificados:** `src/engine/deviceCatalog.ts`, `src/engine/sourceManager.ts`, `src/engine/programCompositor.ts`, `src/engine/studioCoordinator.ts`, `src/hooks/useStudioEngine.ts`, `src/App.tsx`, `src/components/CameraViewport.tsx`, `src/components/SidebarControls.tsx`, `src/components/LeftStudioPanel.tsx`, `tests/deviceCatalog.test.ts`, `tests/sourceManager.test.ts`, `tests/studioIntegration.test.ts`, `PROJECT-MASTER.md`.
- **Verificación ejecutada en entorno Linux (sandbox):**
  - `npm test` (`tsx --test tests/*.test.ts`): **140/140 pruebas superadas** (`131` base de `CP-P03-B` + `4` pruebas en `tests/deviceCatalog.test.ts` + `3` pruebas en `tests/sourceManager.test.ts` de constraints `{ exact }`, rollback transaccional y evento `devices-changed` + `2` pruebas en `tests/studioIntegration.test.ts` de cambio seguro a iPhone Continuity en `StudioCoordinator`, preservación de `ProgramCanvas`/capas/audio, rollback, bloqueo durante grabación y segunda cámara simultánea).
  - `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
  - `npm run build` y `node scripts/build-electron.mjs`: compilación Web (`dist/`) y Electron (`dist-electron/`) correcta.
  - Archivos protegidos sin cambios (`package-lock.json` SHA-256 `4a18b3173af07dc1347e0ae89defc004537465e6b50fe07574a16e0e16807bb0`, `build-resources/icon.icns` `1d44fdcc29cd031a91e4ca5cc86e4a350a9661d08393528ce0c3dd232e60ec73`, `build-resources/icon.png` `9d7b65e01da51627706a8ba76203df569b8859db4f281b496e81374299517b1b`, `electron-builder.yml`, `build-resources/entitlements.mac.plist`, `electron/main.ts`, `package.json`).
- **Limitaciones honestas del entorno:**
  - En este contenedor Linux no existen cámaras físicas AVFoundation, hardware Continuity Camera (iPhone) ni GPU Metal/ANGLE real; las pruebas automatizadas verifican la lógica del motor con streams y descriptores simulados. La enumeración real del iPhone dentro de Chromium/Electron en macOS ARM64 requiere validación física.
  - Siguen sin iniciarse `CP-P03-C..E`, `CP-P04` ni `CP-P05`.

### 17.4 Checklist de Aceptación Física macOS ARM64 + iPhone (`CP-P03-B1`)

1. **Verificación técnica previa en Mac DEV (`~/Documents/GitHub/OpticaStudio-DEV-SHARED`)**
   - Ruta: Terminal antes de instalar: `npm test && npm run lint && npm run desktop:build`.
   - Resultado esperado: **140/140** pruebas superadas, `0` errores TypeScript y compilación ARM64 sin cambios en firmas/iconos protegidos.
2. **Comprobación de enumeración real de Chromium/Electron vs `system_profiler SPCameraDataType`**
   - Ruta: Con el iPhone desbloqueado/conectado por Continuity Camera (y visible en `system_profiler SPCameraDataType`), abrir la aplicación compilada en `/Applications/Optica Studio.app`, conceder permiso de cámara y consultar en DevTools `await navigator.mediaDevices.enumerateDevices()`.
   - Resultado esperado: verificar si aparecen tanto `FaceTime HD Camera` como `iPhone Camera` en `videoinput` con `deviceId` distintos. *(Si Chromium no enumera el iPhone pese a mostrarse en `system_profiler`, revisar permisos y el comportamiento de AVFoundation/Electron. La clave `NSCameraUseContinuityCameraDeviceType` es una hipótesis que requiere una prueba comparativa.)*
3. **Cambio de cámara desde barra inferior del visor en modo Studio**
   - Ruta: Barra superior **Estudio** → barra inferior de `CameraViewport` → pulsar botón **Actualizar cámaras conectadas** → abrir el desplegable de cámara activa → seleccionar cámara del iPhone y luego volver a `FaceTime HD Camera`.
   - Resultado esperado: aparece el listado real actualizado; la imagen cambia a la cámara elegida conservando escenas, capas, filtros, recorte IA, nivel de audio y el mismo `ProgramCanvas` sin abrir flujo Legacy ni dejar dos capturas activas de la cámara anterior.
4. **Cambio desde Inspector lateral y reflejo unificado**
   - Ruta: Panel derecho **Estudio → Óptica → Cámara física** → pulsar **Actualizar lista de cámaras** → cambiar de cámara en el selector.
   - Resultado esperado: la barra inferior del visor y **Cámara física** muestran el mismo dispositivo real activo; la vista y los overrides de capa se mantienen intactos.
5. **Detección automática al conectar o desconectar el iPhone en caliente (`devicechange`)**
   - Ruta: Con **Estudio** abierto (y también probando con el popover **Capas/Fuentes → + Añadir fuente al estudio → Cámara** abierto), conectar/despertar el iPhone y luego desconectarlo o apagar Continuity Camera.
   - Resultado esperado: la lista se actualiza automáticamente sin reiniciar la app (y el botón **Actualizar** responde manualmente en cualquier momento). Si se desconecta una cámara activa sin alternativa, se muestra estado honesto sin nombres ficticios.
6. **Bloqueo seguro durante grabación activa**
   - Ruta: Iniciar una grabación breve en **Grabación → Iniciar grabación** e intentar cambiar la cámara física desde el selector inferior o **Óptica → Cámara física**.
   - Resultado esperado: el cambio se bloquea limpiamente con aviso informativo sin corromper la grabación en curso ni alterar el dispositivo grabado.
7. **Segunda cámara simultánea en escena (FaceTime + iPhone)**
   - Ruta: Panel izquierdo **Fuentes / Capas → + Añadir fuente al estudio → Cámara** → elegir `iPhone` → **Añadir a la escena**.
   - Resultado esperado: ambas cámaras conviven en la misma escena sin interferirse ni reiniciar la cámara principal, y `switchCameraSourceDevice` sobre la capa seleccionada solo reemplaza esa capa.


### Validación local CP-P03-B1 — 2026-11-30

- AI Studio completó B1; recibido mediante dev db5c81d. Restaurados package-lock.json y permiso ejecutable del lanzador desde e9150b4. Archivos protegidos Electron, modelos, CI, iconos y empaquetado sin cambios.
- Mac ARM64: npm test 140/140, lint y desktop:build correctos; C3 ELECTRON PASS con regresiones R3, MediaPipe local, recuperación CPU y paridad de muestras de los cuatro blend modes. Firma ad hoc del paquete verificada, sin notarización. SHA-256 app.asar B1: 6ff3909ea2e96807295e9fe79fce33a6d94df070e09a7c3c037c6982a8455134.
- system_profiler enumera FaceTime HD e iPhone. Todavía no se verificó enumeración dentro de Electron B1 ni cambio físico de cámara; ausencia de NSCameraUseContinuityCameraDeviceType es una hipótesis, no causa confirmada.
- Sustitución bloqueada por comprobación de seguridad de herramienta remota; no se ejecutó. Paquete B1 disponible temporalmente en release/mac-arm64/Optica Studio.app dentro del DEV. Instalación única vigente B hash 4faf42b367a3b005491e120c87787df0398557f39bc1a449a9e7eeeb88a7e839 intacta; respaldo único anterior intacto. Sin procesos activos detectados. No se creó respaldo temporal porque no hubo sustitución. Limpiar compilaciones al terminar instalación válida.
- Pendiente instalar y ejecutar checklist físico de sección 17.4; no avanzar a C.

### Instalación CP-P03-B1 — 2026-11-30

- Sustitución reversible desde Descargas ejecutada correctamente mediante Desktop Commander, cuenta Multitrend, Mac ARM64. Sin procesos anteriores activos antes del cambio.
- Perfil temporal creado y comparado con ambos perfiles de origen mediante diff -qr; respaldo anterior conservado hasta aceptación física. No se modificó el perfil activo.
- Aplicación instalada en /Applications/Optica Studio.app: SHA-256 app.asar 6ff3909ea2e96807295e9fe79fce33a6d94df070e09a7c3c037c6982a8455134; codesign --verify --deep --strict correcto.
- Arranque verificado: proceso principal PID 27140 y cinco helpers, todos bajo /Applications/Optica Studio.app. Bundle B anterior trasladado de forma reversible a Papelera, sin borrado permanente. Compilaciones dist, dist-electron, release y carpeta temporal de Descargas trasladadas a Papelera; no se vació.
- system_profiler confirma FaceTime HD e iPhone, todavía pendiente prueba física de enumeración y cambio en Electron. Mantener CP-P03-C sin iniciar hasta aceptación física de B1.

### Corrección de metadatos y consolidación de B1 — 2026-11-30

- Al cambiar de cámara, SourceManager prioriza las dimensiones del fotograma nuevo cuando están disponibles. Si el nuevo dispositivo no informa dimensiones o FPS, se descartan los valores de la cámara anterior. Se verificaron ambos casos en Node con adaptadores simulados.
- Vite resuelve la raíz del proyecto desde import.meta.url, compatible con la carga ESM de la configuración. Pasaron 141/141 pruebas, lint, compilación web/Electron y empaquetado ARM64. Firma local ad hoc verificada, sin notarización. SHA-256 instalado: `c5521dc4cb26924cd21c3610135163c525f58c0dbe5b74904af7dfc8139668ce`. Se verificó el proceso principal y los auxiliares bajo /Applications/Optica Studio.app.
- El checkout estable local de main dependía del mismo directorio Git que dev. Se convirtió OpticaStudio-DEV-SHARED en repositorio independiente en el mismo lugar, se conservó node_modules y se retiró a Papelera el checkout anterior limpio, un log redundante, el respaldo documental histórico y el bundle B1 sustituido. main sigue disponible en GitHub. Se retiraron las compilaciones generadas y se conservó un único respaldo verificado del perfil activo. El perfil activo y las grabaciones se preservaron.
- AI Studio está vinculado al repositorio original. La interfaz muestra main aunque la rama remota predeterminada es dev. Antes de otro push desde AI Studio, verificar el destino real y revisar el diff de lockfile, iconos y lanzador. En este checkpoint el flujo es exclusivamente pull hacia AI Studio.
- Prueba adicional a 17.4: con una capa de iPhone y una referencia claramente asimétrica, hacer una captura y grabar un clip breve con el teléfono en horizontal y repetir en vertical. Comparar dimensiones intrínsecas, encuadre del visor y archivo guardado. Luego girar el iPhone con el visor en vivo y repetir la comprobación. Mantener el tamaño de salida fijo al grabar. El parche corrige el cambio de fuente; el giro en caliente sigue pendiente de confirmación con hardware.

### Orden de trabajo después de la aceptación física

1. Cerrar B1 con la matriz de cámaras de 17.4. Si cambia el tamaño del fotograma al girar y la interfaz queda desactualizada, propagar el evento resize del elemento de video. Si el tamaño se mantiene, separar orientación de señal y recorte de capa antes de introducir una rotación manual. Verificar también dos fuentes apuntando al mismo dispositivo: al adquirir una pista compartida se crea un elemento de video sin pasar por el adaptador que llama a play().
2. Continuar P03-C a E con perfiles a 1080p y dos fuentes. Medir tiempo por cuadro y cuadros perdidos antes de optimizar, conservar el recorte aprobado y la paridad del compositor. Validar 4K como objetivo independiente.
3. P04: validar mezcla Web Audio por fuente y sincronización A/V en un clip con cámara, pantalla y micrófono.
4. P05: reemplazar el acumulador en memoria de App.tsx para grabaciones largas en Electron por escritura incremental; medir memoria y verificar finalización, cancelación y recuperación ante interrupción.
5. P06: incorporar herramientas de demos después de validar el flujo base de grabación.


## 18. CP-P03-C1 — Gestión de fuentes y diagnóstico de cámaras

- El panel **Estudio → Fuentes** permite eliminar fuentes con y sin uso. Antes de confirmar muestra las escenas afectadas. El motor elimina la fuente, las capas y el audio referenciados en una operación de proyecto, conserva el orden de las otras capas y libera los recursos de la fuente. La eliminación queda bloqueada mientras se graba o se está dando de alta una fuente. Los archivos gestionados se retiran solo tras guardar correctamente y si ninguna otra fuente los referencia.
- El formulario **Añadir** queda dentro del panel con desplazamiento vertical desde **Fuentes** y **Capas**. El selector de dispositivos se actualiza al abrir, pulsar **Actualizar** o producirse un cambio de dispositivos. Los fotogramas del visor ya no reinician la consulta.
- Las cámaras publican cambios de tamaño del fotograma por `loadedmetadata` y `resize`. El inspector oculta el último tamaño al perder señal. Un error de restricción sobre `deviceId` ahora identifica un dispositivo no disponible. Dos fuentes con la misma cámara reproducen la pista compartida en ambos elementos de video. **Reconectar** puede adquirir una cámara o un micrófono guardado que quedó sin consumidor activo.
- Hardware observado en B1: Continuity Camera entregó 1920 × 1080 y AVFoundation informó 0°. Más tarde el iPhone dejó de estar en la lista de macOS. Los cambios de tamaño simulados se prueban en ambos sentidos de la cadena. Queda pendiente reproducir un giro completo con la conexión activa. Si el iPhone mantiene una señal horizontal, el encuadre 9:16 con **Todo sin recorte** conserva la imagen horizontal completa.
- Regresión técnica: 146/146 pruebas Node, TypeScript, compilación web y Electron, paquete ARM64 con firma local ad hoc verificada y sin notarización.

### Aceptación física

1. En **Fuentes → Añadir**, abrir los tipos Cámara y Micrófono. El formulario y sus controles quedan dentro del panel, y la lista termina de cargar. Repetir desde **Capas → Añadir** con el panel estrecho.
2. En **Fuentes**, abrir el botón **Eliminar fuente** de una fuente que se usa en más de una escena. El diálogo muestra esas escenas. **Cancelar** conserva la fuente. Repetir con una fuente de prueba, confirmar y volver a abrir el proyecto. La fuente desaparece de la lista y de las escenas afectadas. Durante una grabación el botón queda inactivo.
3. Con FaceTime en espera, pulsar **Fuentes → Reconectar**. Debe volver el video y el inspector debe mostrar sus dimensiones reales. Enchufar el iPhone y seleccionarlo desde una capa de cámara, con el lienzo en 9:16 y zoom 1×. Mantenerlo horizontal y luego vertical durante la misma conexión, verificar las dimensiones de la señal de entrada y que la salida siga en 1080 × 1920. Repetir al desconectar y reconectar.
4. Después de la aceptación del iPhone, medir tiempo por fotograma y cuadros perdidos con dos fuentes simultáneas a 1080p para continuar CP-P03-C a E.

### Instalación y comprobación en la Mac

- Instalación única verificada en /Applications/Optica Studio.app. SHA-256 app.asar: 310cf7c2d004ad2b0b25f9c3c00c970ee5b8eb16a1099d9bd87588c9b7da2490. Se comprobó el arranque con FaceTime en vivo y señal horizontal de 1920 × 1080, con la salida 9:16 existente.
- Comprobado en la interfaz: el formulario aparece dentro del panel desde Fuentes y Capas, enumera cámaras y micrófonos, y permite cambiar el tipo. Con una fuente en uso, el diálogo indica la escena afectada. Se comprobó que Cancelar conserva la fuente. La eliminación confirmada y la restauración tras guardar se comprobaron con el adaptador de almacenamiento de pruebas y en la sesión de validación del usuario.
- Paquete anterior trasladado a Papelera, temporales de compilación retirados y respaldo anterior del perfil rotado tras verificar la instalación.


## 19. CP-P03-C2 — Cadencia del compositor a 1080p (2026-12-01)

- El usuario confirmó que pudo eliminar fuentes en CP-P03-C1.
- El compositor mantiene plazos de render a intervalos fijos. Los refrescos tempranos del monitor se omiten sin contarlos como cuadros perdidos. Los redibujos manuales quedan fuera de la muestra de cadencia y no desplazan el próximo plazo.
- **Grabación → Laboratorio Experimental · Studio Engine → Ver diagnóstico** muestra FPS efectivos, coste promedio y máximo del compositor en CPU y cuadros de programa omitidos durante la última muestra de al menos un segundo. La medida no representa el tiempo de IA, GPU ni cuadros descartados por el archivo codificado.
- Pruebas ARM64: 147/147, TypeScript, compilación web/Electron y regresión Electron C3 con MediaPipe, recuperación y paridad Canvas2D/WebGL2. La prueba de cadencia se ejecuta con `./node_modules/.bin/electron tests/electron/c3-runner.cjs --pacing` y dos superficies animadas. Se descarta la primera ventana de calentamiento. En dos ventanas de unos dos segundos, ambos backends dieron aproximadamente 30 fps y cero cuadros omitidos en 1920 × 1080 y 1080 × 1920. Promedios CPU de la corrida: WebGL2 0,52 ms horizontal y 0,25 ms vertical, Canvas2D 0,25 ms horizontal y 0,18 ms vertical.
- Verificación en la aplicación instalada sobre WebGL2, salida 1080 × 1920: FaceTime, iPhone y micrófono en vivo, 30,0 fps, 0 cuadros omitidos y 0,13 ms CPU de media en la primera muestra. En la lectura siguiente el iPhone figuró desconectado. Esto deja pendiente una medición sostenida con ambas cámaras y la prueba de giro con señal activa.
- Paquete ARM64 instalado en /Applications/Optica Studio.app, firma local ad hoc verificada y sin notarización. SHA-256 app.asar: d9109a19fd5687b25fc04925c3c3c07f1fd81f099556b60d8000b188c302a190. Se trasladó el bundle anterior a Papelera, se retiraron compilaciones temporales y se rotó el respaldo verificado del perfil.

### Aceptación y siguiente paso

1. Con FaceTime e iPhone como capas visibles y el proyecto en 1080p, abrir **Grabación → Laboratorio Experimental · Studio Engine → Ver diagnóstico**. Tomar muestras al comienzo y tras 30 segundos. Verificar dos cámaras vivas, salida fija y registrar FPS y cuadros omitidos de cada muestra.
2. Girar el iPhone con Continuity Camera activa y seleccionar su capa desde **Estudio → Capas**. En el inspector **Óptica → Cámara física**, comparar dimensiones de señal y del lienzo. Si el iPhone se desconecta, registrar la desconexión por separado.
3. Continuar CP-P03-D con el coste de filtros, recorte y composición a 1080p. Evaluar 4K aparte.

---

## 20. `CP-P03-C3` — Barra inferior adaptable (`CameraViewport` · estado: instalado para validación en Mac)

### 20.1 Diagnóstico de causa raíz

- **Causa confirmada del solapamiento observado en Mac ARM64** (Studio Engine, **Grabación**, escena `Tutorial IA (PiP)`, lienzo `1080×1920`):
  1. `CameraViewport.tsx` delegaba el layout de la barra inferior a `@container stage` (`660px`, `760px`, `920px` en `src/index.css`) manteniendo un bloque central monolítico con `shrink-0` (`~685–755px` al aparecer las etiquetas `Enfoque` y `Flotante` a partir de `660px`) más la tira de capturas recientes/Galería a `920px` (`~185px`).
  2. El grupo izquierdo de metadatos (`.stage-meta-group`) solo aparecía desde `760px` con `min-w-0 shrink` pero **sin `overflow-hidden`** y con un `<select>` de cámara sin `min-w-0` ni envoltorio truncable (`FaceTime HD Camera` + botón refresco + `1920×1080` + vúmetro `w-12` ≈ `220–290px`).
  3. Entre `760px` y `~1080px` (escenario comprimido al abrir/ajustar panel izquierdo e inspector derecho), Flexbox encogía `.stage-meta-group` a `0–60px` mientras sus hijos pintaban fuera de la caja, superponiéndose directamente sobre `Espejo`, `90°`, `Congelar`, `Enfoque`, `EIS` y `AF`. Por debajo de `760px`, la media query ocultaba por completo `.stage-meta-group` (`display: none`) y la clase `overflow-x-auto` recortaba controles esenciales.
  4. Los popovers del dock (`Fuentes compartidas`) usaban `w-[min(92vw,360px)]`, pudiendo invadir paneles laterales en anchos intermedios, y el handler global de teclado en `App.tsx` podía disparar `Space`/deselección aunque un diálogo de la barra hubiera consumido `Escape`.

### 20.2 Alcance e implementación (`CP-P03-C3`)

- **`src/components/dockLayout.ts`** *(nuevo)*:
  - Planificador determinista `computeBottomDockLayout(stageWidthPx)` medido sobre el ancho efectivo del contenedor `.stage-container` (vía `useLayoutEffect` + `ResizeObserver` en `CameraViewport`), con presupuestos no solapados por tramo:
    - `full` (`>= 1400px`): metadatos completos (`metaMaxWidthPx: 330`), barra óptica completa con etiqueta `Enfoque`, Zoom, `Compartir pantalla`, `Flotante`, 3 miniaturas y `Galería`.
    - `comfortable` (`1040–1399px`): barra óptica compacta (`90°`/`EIS`/`AF`, `Enfoque` solo icono), Zoom, `Flotante` icono y `Galería` (`Compartir pantalla` desde `1200px`, `Pantalla` en `1040–1199px`, 2 miniaturas desde `1240px`).
    - `medium` (`820–1039px`): 6 iconos ópticos accesibles en barra, `Pantalla`, botón **«Más controles»** (`Más` en `< 900px`) que agrupa Zoom, `Flotante`, `Galería` y miniaturas recientes.
    - `compact` (`560–819px`): metadatos visibles con truncado seguro y vúmetro compacto + **«Más controles»** (óptica + Zoom + `Flotante` + `Galería` + miniaturas) + acceso directo a **Foto**, **Pantalla** (icono `< 660px`, texto `>= 660px`) y **Grabar** (o **Pausar/Reanudar + Detener** durante grabación).
    - `narrow` (`< 560px`): modo apilado en 2 filas flexibles (`stacked: true`, fila 2 con `flex-wrap`) sin scroll horizontal ni ocultación de metadatos o controles esenciales.
- **`src/components/CameraViewport.tsx`**:
  - Sustituye `overflow-x-auto` y la ocultación de metadatos por `overflow-hidden`, envoltorio `min-w-0 flex-1 max-w-[164px]` en `<select>`, preservando selector de cámara, refresco, **Reintentar** (cuando `!live`), resolución y vúmetro accesibles en todo ancho.
  - Integra el diálogo **«Más controles»** (`role="dialog"`, `aria-haspopup="dialog"`, `aria-expanded`, apertura mutuamente excluyente con **Fuentes compartidas**, cierre automático en Modo Cine/Galería/ensanchamiento, anclaje relativo al ancho y altura del escenario con `w-[min(calc(100%-1rem),348px)]` y `w-[min(calc(100%-1rem),360px)]`, foco inicial al abrir y cierre por `Escape` en fase de captura con retorno del foco al disparador).
  - Reutiliza íntegramente `GlassButton`, `GlassIconButton`, `GlassTooltip` y `glassMaterialClass('dense')`, manteniendo intactos `ProgramCanvas`, grabación, selector de cámaras B1 y gestión de fuentes C1.
- **`src/index.css`**:
  - Mantiene `container-type: inline-size; container-name: stage;` en `.stage-container` y retira las reglas `@container stage` heredadas de `660px` / `760px` / `920px` (`.stage-meta-group`, `.stage-recent-strip`, `.stage-pip-label`).
- **`src/App.tsx`**:
  - Respeta `e.defaultPrevented` y diálogos abiertos (`[role="dialog"]`) en el listener global de teclado para que `Escape`/`Space` en popovers del dock no disparen foto ni deseleccionen capa; pasa el `sensorSize` real de Studio Engine (`studioCameraUi?.sensorSize`) al dock de `CameraViewport`.
- **`tests/dockLayout.test.ts`** *(nuevo)*:
  - Valida presupuestos no solapados y umbrales (`320px` a `1600px`), render SSR real (`renderToStaticMarkup`) de `<CameraViewport>` en la matriz completa (`380`, `559`, `660`, `697`, `820`, `925`, `1040`, `1400`), ausencia de `overflow-x-auto`, visibilidad continua de cámara/resolución/vúmetro/`Foto`/`Compartir pantalla`/`Grabar`, estados de `Reintentar`, resolución vertical `(V)`, grabación (`Pausar`/`Detener`), Modo Cine y limpieza CSS.

### 20.3 Archivos modificados y resultados de verificación (contenedor Linux AI Studio)

- **Archivos creados/modificados:** `src/components/dockLayout.ts`, `src/components/CameraViewport.tsx`, `src/index.css`, `src/App.tsx`, `tests/dockLayout.test.ts`, `PROJECT-MASTER.md`.
- **Archivos protegidos:** la exportación de AI Studio incluyó un cambio adicional en `package-lock.json`. La revisión en Mac conservó el archivo de `dev` e incorporó únicamente los seis archivos de C3. `package.json`, los recursos protegidos y `main` quedaron intactos. `CP-P03-D` sigue pendiente.
- **Comprobaciones ejecutadas tras la edición:**
  - `npm test` (`tsx --test tests/*.test.ts`): **151/151 pruebas superadas** (`147` base de `C2` + `4` nuevas en `tests/dockLayout.test.ts` cubriendo `computeBottomDockLayout` y render SSR `renderToStaticMarkup` de `CameraViewport`).
  - `npm run lint` (`tsc --noEmit && tsc -p electron/tsconfig.json --noEmit`): **0 errores**.
  - `npm run build && node scripts/build-electron.mjs`: compilación Web (`dist/`) y Electron (`dist-electron/`) sin errores; sin archivos `*sync*` ni de prueba en `public/` o `dist/`.
- **Bloqueos / limitaciones honestas del entorno contenedor Linux:**
  - **Renderizado visual en vivo / capturas Chromium/Electron bloqueados aquí:** no existe `playwright`, `chrome`, servidor gráfico X11/Xvfb ni la librería compartida `libgtk-3.so.0` necesaria para arrancar el binario de Electron en este sandbox (`error while loading shared libraries: libgtk-3.so.0`), por lo que la geometría en pantalla y las capturas visuales quedan pendientes de inspección física en macOS ARM64.
  - **Hardware Continuity Camera / Apple Silicon:** sigue pendiente la validación física de C2 (muestra inicial y tras 30 s con FaceTime + iPhone activos y giro físico de iPhone con señal viva), así como verificar visualmente el layout en Electron real antes de aprobar `CP-P03-C3`.
  - **Git en sandbox:** el workspace del editor no incluye carpeta `.git`; la sincronización hacia `javiergz28/OpticaStudio` rama `dev` (desde `2ca700576e78b7cb8eb26cee8cf56d346d12d3ca`) y la revisión de diff se realizan desde el entorno Mac `OpticaStudio-DEV-SHARED` / revisión cruzada.

### 20.4 Matriz visual y checklist de validación en Mac ARM64 + revisión cruzada (`CP-P03-C3`)

1. **Verificación técnica previa en `~/Documents/GitHub/OpticaStudio-DEV-SHARED` (rama `dev`, base `2ca7005`):**
   - Comprobar `git status`, integrar cambios de `CP-P03-C3` revisando que `package-lock.json`, iconos y permisos ejecutables no sufran cambios ajenos.
   - Ejecutar `npm test && npm run lint && npm run desktop:build && ./node_modules/.bin/electron tests/electron/c3-runner.cjs && ./node_modules/.bin/electron tests/electron/c3-runner.cjs --pacing`.
   - Resultado esperado: **151/151** pruebas superadas, `0` errores TypeScript, `C3 ELECTRON PASS` y cadencia `--pacing` estable (~30 fps / 0 cuadros omitidos a 1080p).
2. **Matriz visual del dock inferior en Electron real (Estudio Engine · `Grabación` y `Estudio`, escena `Tutorial IA (PiP)` `1080×1920` y `1920×1080`):**
   - **Panel izquierdo abierto (`240px` y `380px` arrastrando el divisor) + Inspector derecho abierto (`1280×800` y `1440×900`):** el dock entra en `compact` (`~697–819px`); selector FaceTime trunca limpiamente dentro de `dock-metadata-group`, **Refrescar**, resolución y vúmetro permanecen visibles sin tocar ni solaparse con **Más controles**, **Foto**, **Pantalla** ni **Grabar**.
   - **Panel izquierdo colapsado + Inspector derecho abierto (`~925px`):** entra en `medium`; los 6 iconos ópticos, **Más controles**, **Foto**, **Pantalla** y **Grabar** permanecen visibles en una fila sin solapar la cámara ni la resolución.
   - **Ambos paneles colapsados en ventana ancha (`>= 1040px` y `>= 1400px`):** el dock escala a `comfortable`/`full` mostrando controles ópticos, Zoom, **Flotante**, **Galería** y miniaturas recientes sin solapes.
   - **Ventana muy estrecha (`< 560px`):** cambia a `narrow` (2 filas limpias), sin barras de scroll horizontales ni recorte de botones esenciales.
3. **Interacción, accesibilidad y estados en vivo:**
   - Abrir **«Más controles»** (`click` o teclado): verificar que **Espejo**, **Rotar 90°**, **Congelar**, **Área enfoque**, **EIS**, **AF/MF**, **Zoom**, **Flotante**, **Galería** y miniaturas caben dentro del escenario sin invadir paneles laterales ni exceder el alto disponible; pulsar `Escape` cierra el popover y devuelve el foco al botón **Más controles** sin deseleccionar la capa ni disparar Foto. Repetir con **Fuentes compartidas** (ambos popovers se cierran mutuamente al alternar).
   - Iniciar grabación (**Grabar**) en anchos estrechos (`< 560px`, `~697px`, `~925px`): **Pausar/Reanudar** y **Detener**, además de **Foto** y **Pantalla**, siguen visibles y clicables en todo momento.
   - Comprobar nombres largos de cámara (`Cámara de Continuity (iPhone ...)`), estado **Reintentar** con cámara desconectada, Modo Cine (`C`) y regresión **C1** (**Estudio → Fuentes / Capas → + Añadir** y confirmación segura al eliminar).
4. **Regla de cierre antes de `CP-P03-D`:**
   - Una vez superada esta matriz y los pendientes hardware de C2 (muestra inicial + 30 s + giro físico de Continuity Camera) con paquete único ARM64 en `/Applications/Optica Studio.app`, marcar `CP-P03-C3` como aprobado en `PROJECT-MASTER.md` y solo entonces iniciar `CP-P03-D`.


### 20.5 Revisión técnica e instalación en Mac ARM64 (2026-12-01)

- Base de revisión `2ca700576e78b7cb8eb26cee8cf56d346d12d3ca`. Candidato en `review/cp-p03-c3`, pendiente de validación física y aceptación de Javier antes de integrar en `dev`.
- **Mac ARM64:** 151/151 pruebas, TypeScript sin errores, compilación web/Electron y empaquetado ARM64 correctos. El compositor pasó regresión de MediaPipe, recuperación y paridad. La prueba sintética de cadencia dio aproximadamente 30 fps y cero cuadros omitidos en 1920 × 1080 y 1080 × 1920 con Canvas2D y WebGL2.
- **Geometría en Electron con señal simulada:** anchos de ventana 768, 960, 1100, 1280, 1440, 1680 y 1900 px. Ancho efectivo del escenario 768, 692, 832, 593, 714, 932 y 1152 px, respectivamente. Los botones y selectores visibles quedaron dentro de la barra. Foto, Pantalla y Grabar estuvieron disponibles en los siete casos. Escape cerró «Más controles» y devolvió el foco. Los extremos de ancho se cubrieron con pruebas estáticas de planificación y renderizado.
- **App instalada:** arranque desde `/Applications/Optica Studio.app`. Se comprobó el menú «Más controles», su cierre por Escape y la disponibilidad de los controles esenciales al colapsar el panel izquierdo. Se restauró el panel y la galería mostraba tres elementos. Firma local verificada. SHA-256 de `app.asar`: `9d165ee71d696cb3473800ab35db1f614110a1a697c99621a007617645015eb6`.
- **Sustitución:** retirado el bundle C2 regenerable (293 MiB medidos con `du`). Se conservó el perfil activo y se rotó el respaldo verificado `OpticaStudio-Backups/Perfil-anterior`. El registro de macOS conserva referencias históricas a la Papelera. Se retiraron la exportación ZIP de C3 y los compilados y temporales regenerables de esta revisión.
- **Pendiente físico:** validar con FaceTime e iPhone activos, medir cadencia al inicio y a los 30 segundos, girar el iPhone observando resolución y orientación, y comprobar una grabación real con el panel abierto y cerrado. Seguir con CP-P03-D tras la aceptación.


## 21. Correctivo de orientación y encuadre del iPhone (2026-12-01)

- Javier confirmó que Continuity Camera no gira al mover físicamente el iPhone y que el encuadre inicial era horizontal. macOS enumeró FaceTime HD y el iPhone en la revisión. La observación anterior de B1 registró 1920 × 1080 con orientación 0°. Queda pendiente observar una prueba completa de giro físico con señal activa en este paquete.
- **Capa nueva de móvil en Studio:** encuadre 9:16, ajuste «Todo sin recorte», zoom 1×. Al cambiar al iPhone en una escena con una sola capa visual visible y editable, la salida también cambia a 9:16. En escenas multicapa se conserva el formato de la composición. Se conservan los encuadres guardados al volver a abrir el proyecto.
- **Óptica → Cámara física → Rotar 90°** y el botón del dock operan sobre la fuente de cámara seleccionada. La corrección manual se guarda por fuente, se aplica antes de componer la escena y no reinicia la captura ni redimensiona la salida. Si el proveedor cambia el tamaño del fotograma, se adapta la geometría a la señal. Si mantiene la misma señal horizontal, la app depende del giro manual para una imagen que llegue de costado. Una señal horizontal que ya llega derecha se vería completa con espacio libre en el marco vertical.
- **Verificación técnica:** 151/151, TypeScript, compilación y empaquetado Mac ARM64. Prueba de integración para proporción y ajuste de capa nueva y reacoplada, giro aislado del iPhone y pista preservada. Prueba gráfica en Electron con señal asimétrica para verificar giro de 90° sin recorte. Paquete firmado localmente en `/Applications/Optica Studio.app`, SHA-256 de `app.asar`: `b8f24ef5350d3616d71b46356b54211bede37b16601d822461c264eb5977b8ea`.
- **Aceptación física:** en Estudio, seleccionar la capa del iPhone y abrir Óptica → Cámara física. Girar el teléfono y comparar el sensor al comienzo y al final. Si la imagen llega de costado, probar «Rotar 90°» hasta enderezarla y comprobar que FaceTime siga igual. En una escena exclusiva de cámara, seleccionar el iPhone y comprobar salida 9:16, encuadre completo y un clip corto. En una escena con ventana compartida, comprobar que la capa nueva conserve 9:16 y que la salida mantenga su formato previo.

## 22. CP-P03-D — Medición inicial de filtros, recorte y composición (2026-12-01)

- Ejecutar `./node_modules/.bin/electron tests/electron/c3-runner.cjs --filtered-pacing`. El escenario animado usa dos superficies sintéticas, filtro Clarendon aplicado por el pipeline de cámara, recorte de cuatro bordes y composición a 30 fps. Se descarta la primera muestra de calentamiento. Se informan por separado el tiempo síncrono de la llamada del filtro y el del compositor. Estos valores no miden por separado GPU, captura o codificación.
- Mac ARM64, con WebGL2 y Canvas2D, horizontal 1920 × 1080 y vertical 1080 × 1920: **29,92–29,99 fps y cero cuadros omitidos** en las cuatro combinaciones durante las dos ventanas medidas de aproximadamente dos segundos por combinación en conjunto. La regresión de MediaPipe, transparencia, recuperación y paridad visual pasó.
- **Pendiente:** medir 30 segundos con las dos cámaras reales, ventana compartida, recorte de persona activo y una grabación. Comparar tiempos de filtro y compositor con el coste de segmentación y verificar estabilidad del archivo. Evaluar optimizaciones con esas mediciones antes de ampliar a 4K. `dev` queda como base hasta la validación de Javier.

### Verificación de la instalación

- Se sustituyó el paquete C3 anterior (292 MiB medidos con `du`) por el correctivo, se verificó el arranque desde Aplicaciones y se retiraron compilados y logs temporales. Se conservó el perfil y se rotó el respaldo único.
- En la aplicación instalada, se observó el iPhone en vivo con sensor 1920 × 1080 horizontal. Se ajustó la capa que ya estaba guardada a 9:16, Todo (Contain), 1× y recorte de cero en los cuatro bordes. El lienzo quedó en 1080 × 1920. La comprobación del giro del teléfono sigue pendiente.
- Dos lecturas del diagnóstico nativo con FaceTime, iPhone y micrófono en vivo, separadas por más de 30 s. WebGL2 a 1080 × 1920 registró 30,0 y 29,9 fps, cero cuadros omitidos en ambas y 0,28 ms CPU promedio por muestra. Pantalla y ventana estaban en espera y no se grabó.
- Se solicitó en Google AI Studio la revisión de solo lectura del candidato `7d6c387`. La integración final queda pendiente de validar el hardware y conciliar la rama.

### Revisión cruzada y segundo paquete

- Gemini leyó el diff de `7d6c387` y señaló tres casos corregidos en el candidato: giro durante grabación o con capa bloqueada, caja antigua al convertir una escena de cámara única a 9:16 y corrección manual aplicada de nuevo al cambiar la orientación de fotograma. La corrección manual conserva la orientación de entrada al momento de aplicarla y se suspende cuando la pista cambia de horizontal a vertical o viceversa. El inspector aclara el alcance de los controles de cámara principal ante una secundaria seleccionada.
- Resultado posterior: 152/152, lint, compilación, firma local y regresión en Electron. Instalado desde una sola ruta, con respaldo verificado del perfil, paquete anterior y temporales retirados. SHA-256 actualizado de `app.asar`: `13c1192dea507e64decc6172b5dace7036012531e6fab31b82554233b9766439`.
- Segunda corrida sintética CP-P03-D (ms de llamadas CPU, promedio/máximo, filtro y compositor respectivamente).

| Backend | Salida | FPS | Cuadros omitidos | Filtro (ms) | Compositor (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| WebGL2 | 1920 × 1080 | 30,02 | 0 | 0,115 / 0,2 | 0,142 / 0,3 |
| Canvas2D | 1920 × 1080 | 29,99 | 0 | 0,128 / 0,3 | 0,093 / 0,2 |
| WebGL2 | 1080 × 1920 | 29,96 | 0 | 0,120 / 0,2 | 0,133 / 0,2 |
| Canvas2D | 1080 × 1920 | 29,95 | 0 | 0,120 / 0,2 | 0,083 / 0,2 |

- La prueba filtrada usa superficies sintéticas a tamaño de salida y el renderizador de cámara directamente. Queda pendiente medir la ruta completa con resolver de contextos, segmentación, pantalla compartida y grabación, así como el giro físico. Se conserva el encuadre completo aun si la señal de entrada es horizontal.


## 23. CP-P03-D — Reapertura y grabación vertical en Electron (2026-12-02)

El candidato de aplicación `8b840fc` reproduce y corrige una incoherencia del inspector. Con una preferencia Legacy en 1080p horizontal y un proyecto Studio guardado en 720p vertical, el selector mostraba 16:9 aunque el lienzo ya tenía 720 × 1280 píxeles. Studio ahora lee el formato y la resolución del perfil del proyecto. Legacy mantiene sus preferencias. La prueba cambia 9:16 → 1:1 → 9:16, comprueba que se guarde cada selección y graba desde el botón de la aplicación.

| Prueba en macOS ARM64 | Resultado |
| --- | --- |
| Reapertura, grabación y reproducción desde la galería de prueba | MP4, H.264 y AAC, 720 × 1280, 31,015 s, 602 fotogramas (19,41 fps medios) |
| Segunda corrida con cámara sintética solicitada a 30 fps | En 31,007 s los lectores independientes contaron 649 cuadros de entrada y 568 en la pista de salida. El archivo contenía 596 cuadros en 31,058 s (19,19 fps medios). Los lectores pueden omitir cuadros y sus ventanas difieren de la del MP4. Estos recuentos no miden pérdidas individuales del codificador. |
| Filtro Clarendon y recorte geométrico de dos superficies sintéticas | WebGL2 y Canvas2D, 1080p horizontal y vertical, 29,94–30,01 fps y cero intervalos omitidos en las ventanas cortas del compositor |
| Regresión | 152/152 pruebas de Node, TypeScript, compilación web/Electron y firma local ARM64. La prueba de píxeles de Electron pasó. |

Para repetir en el único DEV, ejecutar `npm run build` y luego `./node_modules/.bin/electron tests/electron/recording-reopen.cjs`. La opción `--restore-only` verifica el formato. Para medir pistas y contar cuadros del archivo, definir `OPTICA_FFPROBE` con la ruta local a ffprobe y añadir `--measure-pacing`. Electron usa un perfil temporal, fuentes ficticias de Chromium y un servidor local. Las grabaciones de prueba quedan fuera de la galería del usuario.

**Instalación comprobada.** Paquete en `/Applications/Optica Studio.app`, SHA-256 de app.asar `a94cd712b3d3f7c6f63aadc12db7f84fc1e5df92a20bf5369473a34a87341da5`. Se comparó el respaldo con el perfil cerrado, se sustituyó el paquete y se verificó su arranque. Se retiró el bundle anterior, se rotó el respaldo único y se preservaron los siete elementos de la galería. Al abrir, la composición del usuario conservó 1:1 y la capa del iPhone mantuvo el ajuste Contener a 1×.

**Revisión de Google AI Studio.** Gemini leyó el cambio hasta `8b840fc`. Aceptó la corrección del selector y los cambios de giro con señal válida como correcciones parciales. Señaló las preferencias ópticas de Legacy que aún se aplican a la cámara principal de Studio, el estado provisional antes de resolver IndexedDB, las etiquetas de filtro/efecto en la galería y el alcance de restablecer preferencias. La lectura de App.tsx confirma que el render de la cámara principal recibe giro de respaldo, espejo, encuadre y zoom globales. Pan es estado de sesión. Si se gira una cámara sin dimensiones válidas, tampoco se guarda la orientación de referencia. El dictamen de CP-P03-D queda abierto.

**Orden tras la validación de esta versión.**

1. Aislar los ajustes ópticos de la cámara principal de las preferencias Legacy y cubrir con una prueba de imagen asimétrica la reapertura con zoom previo y el giro solicitado antes del primer cuadro. Conservar la edición explícita de óptica y los proyectos existentes.
2. Medir la composición, segmentación y escritura del video con dos fuentes animadas y una ventana sintética a cadencia conocida. Comparar marcas temporales de fuente, compositor y archivo, con y sin segmentación, antes de optimizar o certificar 30 fps.
3. Revisar el estado de carga inicial, el restablecimiento de preferencias y qué etiquetas de filtro tiene sentido guardar para una grabación multicapa. La validación física del giro y de captura simultánea con iPhone, FaceTime y ventana se pospuso por decisión de Javier. Mantener el candidato separado de dev hasta la aceptación.

**Comprobación opcional en la instalación.** En Estudio → Óptica → Cámara física, elegir 9:16 en una composición de prueba, cerrar normalmente y reabrir. Se espera que el inspector y el visor recuperen el mismo formato. Al abrir la escena habitual, comprobar su formato guardado y el contador de Galería. Esta comprobación de persistencia puede hacerse sin iniciar una toma física.
