/** Mapa del sistema (backend: app/mapa/flujos.py y services/mapa_service.py). */
import type { UserRole } from './index';

export interface MapaRol {
  id: UserRole;
  etiqueta: string;
  modulos: string[];
}

export interface MapaFlujo {
  origen: UserRole;
  destino: UserRole;
  modulo: string;
  accion: string;
  descripcion: string;
  evento: string | null;
  estado: 'activo' | 'planeado';
}

export interface MapaRolesResp {
  roles: MapaRol[];
  modulos: { id: string; etiqueta: string; roles: UserRole[] }[];
  flujos: MapaFlujo[];
  eventos: { id: string; etiqueta: string }[];
}

export type MapaAgrupar = 'rol' | 'persona';

export interface MapaNodo {
  id: string;
  etiqueta: string;
  rol: UserRole;
  tipo: 'rol' | 'persona';
}

export interface MapaArista {
  origen: string;
  destino: string;
  tipo: string;
  etiqueta: string;
  cantidad: number;
  pendientes: number;
}

export interface MapaActividadResp {
  agrupar: MapaAgrupar;
  desde: string;
  hasta: string;
  nodos: MapaNodo[];
  aristas: MapaArista[];
  resumen: { eventos: number; pendientes: number; por_tipo: Record<string, number> };
  generado_en: string;
}

export interface MapaActividadParams {
  desde: string;
  hasta: string;
  seccion?: number;
  tipo?: string;
  agrupar: MapaAgrupar;
}
