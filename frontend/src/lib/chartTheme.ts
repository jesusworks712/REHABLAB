/**
 * Colores de las gráficas (Recharts), tomados de la paleta de tailwind.config.js.
 * Recharts necesita el color como texto, por eso viven aquí y no como clases.
 *
 * COST_SERIES se validó con el validador de paletas de la skill dataviz
 * (fondo blanco, todos los pares por ser torta): pasa banda de luminosidad, croma,
 * separación para daltonismo y visión normal. No usa verde, ámbar ni rojo porque en
 * RehabLab esos colores significan estado (Óptimo, Bajo/por vencer, Crítico).
 */
export const CHART = {
  /** Líneas de la cuadrícula: el mismo gris de los bordes */
  grid: '#e5e7eb',
  /** Texto de los ejes */
  tick: '#6b7280',
  /** Nombres en el eje de categorías (más oscuro para leer) */
  tickStrong: '#374151',
  /** Línea de referencia (cero) y cursor del tooltip */
  reference: '#9ca3af',
  /** Fondo del cursor al pasar sobre una barra */
  cursor: '#f0f2f5',
  /** Serie única (tendencia, stock por sección): azul de acción */
  series: '#338dfc',
  /** Ganancia / margen positivo */
  gain: '#1a7ae8',
  /** Pérdida / margen negativo: rojo de estado */
  loss: '#dc2626',
  /** Separación entre porciones de la torta */
  gap: '#ffffff',
} as const;

/** Componentes del costo de un examen (torta) */
export const COST_SERIES = {
  direct: '#1757ac',
  labor: '#f47230',
  overhead: '#9887ef',
} as const;
