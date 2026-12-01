export type BottomDockTier =
  | 'full'
  | 'comfortable'
  | 'medium'
  | 'compact'
  | 'narrow';

export interface BottomDockLayoutPlan {
  tier: BottomDockTier;
  /** En anchuras muy estrechas (<560px) se apila en 2 filas limpias sin scroll horizontal ni solapamiento. */
  stacked: boolean;
  /** Muestra los controles ópticos (Espejo, 90°, Congelar, Enfoque, EIS, AF/MF) directamente en la barra. */
  showOpticalInBar: boolean;
  /** Nivel de etiquetas para los controles ópticos en la barra. */
  opticalLabels: 'full' | 'compact-text' | 'icons-only';
  /** Muestra el stepper de Zoom directamente en la barra; en caso contrario vive dentro de «Más controles». */
  showZoomInBar: boolean;
  /** Muestra el botón Monitor Flotante directamente en la barra; en caso contrario vive dentro de «Más controles». */
  showFloatPipInBar: boolean;
  /** Muestra etiqueta de texto junto al icono de Monitor Flotante. */
  floatPipLabel: boolean;
  /** Muestra el botón Galería en la barra; en caso contrario vive dentro de «Más controles». */
  showGalleryInBar: boolean;
  /** Cantidad de miniaturas recientes visibles en la barra. */
  recentThumbCount: 0 | 2 | 3;
  /** Formato del botón esencial de Compartir pantalla / Pantalla activa. */
  shareLabelMode: 'full' | 'short' | 'icon';
  /** Muestra el botón «Más controles» que agrupa los controles secundarios desplazados fuera de la barra. */
  showMoreControlsButton: boolean;
  /** Usa etiqueta compacta «Más» (conservando aria-label="Más controles") en sub-anchos estrechos. */
  moreControlsCompactLabel: boolean;
  /** Usa ancho compacto para el vúmetro de micrófono. */
  compactVuMeter: boolean;
  /** Reserva máxima de ancho (px) del grupo izquierdo de cámara/resolución/vúmetro en 1 fila. */
  metaMaxWidthPx: number;
  /** Cota superior conservadora de la suma de controles + márgenes (para verificación sin desborde). */
  estimatedControlsBudgetPx: number;
}

export const BOTTOM_DOCK_BREAKPOINTS = {
  narrowMaxExclusive: 560,
  compactLabelsMin: 660,
  mediumMin: 820,
  mediumFullMoreMin: 900,
  comfortableMin: 1040,
  comfortableFullShareMin: 1200,
  comfortableThumbsMin: 1240,
  fullMin: 1400,
} as const;

/**
 * Calcula un plan determinista y sin solapamientos para la barra inferior de `CameraViewport`
 * en función del ancho efectivo medido del escenario (`stageWidthPx`).
 *
 * Prioridad invariante:
 * 1. Acceso directo y visible a Foto, Compartir pantalla y Grabar (o Pausar/Reanudar + Detener).
 * 2. Selector de cámara, refresco, reintento (si aplica), resolución y vúmetro accesibles con truncado seguro.
 * 3. Controles secundarios agrupados progresivamente en «Más controles» antes de saturar o desbordar.
 */
export function computeBottomDockLayout(stageWidthPx: number): BottomDockLayoutPlan {
  // Si aún no se midió en montaje inicial, arrancamos conservadores en modo compacto de 1 fila.
  const width = Number.isFinite(stageWidthPx) && stageWidthPx > 0 ? stageWidthPx : 680;

  if (width >= BOTTOM_DOCK_BREAKPOINTS.fullMin) {
    return {
      tier: 'full',
      stacked: false,
      showOpticalInBar: true,
      opticalLabels: 'full',
      showZoomInBar: true,
      showFloatPipInBar: true,
      floatPipLabel: true,
      showGalleryInBar: true,
      recentThumbCount: 3,
      shareLabelMode: 'full',
      showMoreControlsButton: false,
      moreControlsCompactLabel: false,
      compactVuMeter: false,
      metaMaxWidthPx: 330,
      estimatedControlsBudgetPx: 1079,
    };
  }

  if (width >= BOTTOM_DOCK_BREAKPOINTS.comfortableMin) {
    const fullShare = width >= BOTTOM_DOCK_BREAKPOINTS.comfortableFullShareMin;
    const recentThumbCount: 0 | 2 =
      width >= BOTTOM_DOCK_BREAKPOINTS.comfortableThumbsMin ? 2 : 0;
    const shareDelta = fullShare ? 56 : 0;
    const thumbsDelta = recentThumbCount === 2 ? 70 : 0;

    return {
      tier: 'comfortable',
      stacked: false,
      showOpticalInBar: true,
      opticalLabels: 'compact-text',
      showZoomInBar: true,
      showFloatPipInBar: true,
      floatPipLabel: false,
      showGalleryInBar: true,
      recentThumbCount,
      shareLabelMode: fullShare ? 'full' : 'short',
      showMoreControlsButton: false,
      moreControlsCompactLabel: false,
      compactVuMeter: false,
      metaMaxWidthPx: 320,
      estimatedControlsBudgetPx: 789 + shareDelta + thumbsDelta,
    };
  }

  if (width >= BOTTOM_DOCK_BREAKPOINTS.mediumMin) {
    const fullMoreLabel = width >= BOTTOM_DOCK_BREAKPOINTS.mediumFullMoreMin;
    return {
      tier: 'medium',
      stacked: false,
      showOpticalInBar: true,
      opticalLabels: 'icons-only',
      showZoomInBar: false,
      showFloatPipInBar: false,
      floatPipLabel: false,
      showGalleryInBar: false,
      recentThumbCount: 0,
      shareLabelMode: 'short',
      showMoreControlsButton: true,
      moreControlsCompactLabel: !fullMoreLabel,
      compactVuMeter: false,
      metaMaxWidthPx: 280,
      estimatedControlsBudgetPx: fullMoreLabel ? 611 : 557,
    };
  }

  if (width >= BOTTOM_DOCK_BREAKPOINTS.narrowMaxExclusive) {
    const wideCompact = width >= BOTTOM_DOCK_BREAKPOINTS.compactLabelsMin;
    return {
      tier: 'compact',
      stacked: false,
      showOpticalInBar: false,
      opticalLabels: 'icons-only',
      showZoomInBar: false,
      showFloatPipInBar: false,
      floatPipLabel: false,
      showGalleryInBar: false,
      recentThumbCount: 0,
      shareLabelMode: wideCompact ? 'short' : 'icon',
      showMoreControlsButton: true,
      moreControlsCompactLabel: !wideCompact,
      compactVuMeter: true,
      metaMaxWidthPx: 256,
      estimatedControlsBudgetPx: wideCompact ? 417 : 303,
    };
  }

  return {
    tier: 'narrow',
    stacked: true,
    showOpticalInBar: false,
    opticalLabels: 'icons-only',
    showZoomInBar: false,
    showFloatPipInBar: false,
    floatPipLabel: false,
    showGalleryInBar: false,
    recentThumbCount: 0,
    shareLabelMode: width >= 390 ? 'short' : 'icon',
    showMoreControlsButton: true,
    moreControlsCompactLabel: width < 420,
    compactVuMeter: true,
    metaMaxWidthPx: 9999,
    estimatedControlsBudgetPx: 300,
  };
}
