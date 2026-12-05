/** Cliente del mapa del sistema: roles y flujos (estático) y actividad (desde la auditoría). */
import api from './api';

import type { MapaActividadParams, MapaActividadResp, MapaRolesResp } from '@/types';

export const mapaService = {
  roles: () => api.get<MapaRolesResp>('/mapa/roles'),
  actividad: (params: MapaActividadParams) => api.get<MapaActividadResp>('/mapa/actividad', { params }),
};
