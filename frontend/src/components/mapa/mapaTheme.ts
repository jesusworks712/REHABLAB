/**
 * Colores por rol y acomodo automático (dagre) del mapa del sistema.
 *
 * Paleta de roles validada con el validador de la skill dataviz (pares todos contra todos):
 * pasa banda de luminosidad, croma y separación para daltonismo; azul y turquesa quedan algo
 * cerca para visión normal, por eso cada nodo lleva SIEMPRE el nombre del rol escrito (el color
 * nunca es la única señal). Sin verde, ámbar ni rojo: en RehabLab significan estado.
 */
import dagre from '@dagrejs/dagre';
import { Position } from '@xyflow/react';
import type { Edge, Node } from '@xyflow/react';

import type { UserRole } from '@/types';

export const ROLE_COLORS: Record<UserRole, string> = {
  admin: '#1e3a5f',
  coordinador: '#257de0',
  auxiliar: '#f47230',
  compras: '#0f9fb3',
  gerencia: '#b39dfa',
  auditor: '#8a6d00',
  bacteriologo: '#64748b',
  estadistica: '#c2417f',
  visor_bodega: '#475569',
};

/** Color de las aristas (neutro; la identidad la llevan los nodos) */
export const EDGE_COLOR = '#64748b';
export const EDGE_PLANNED = '#94a3b8';
export const EDGE_HIGHLIGHT = '#1a73e8';

export interface Size {
  width: number;
  height: number;
}

/** Posiciona los nodos con dagre (arriba → abajo) para que no queden encimados. */
export function layoutNodes<N extends Node>(nodes: N[], edges: Edge[], size: (n: N) => Size, rankdir: 'TB' | 'LR' = 'TB'): N[] {
  const g = new dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
  // De izquierda a derecha las etiquetas van entre columnas: más espacio
  g.setGraph({ rankdir, nodesep: 60, ranksep: rankdir === 'LR' ? 200 : 110, marginx: 20, marginy: 20 });
  // Copia: dagre escribe x/y en el objeto que recibe y el tamaño suele ser una constante compartida
  for (const n of nodes) g.setNode(n.id, { ...size(n) });
  for (const e of edges) if (e.source !== e.target) g.setEdge(e.source, e.target);
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    const { width, height } = size(n);
    return {
      ...n,
      position: { x: p.x - width / 2, y: p.y - height / 2 },
      sourcePosition: rankdir === 'LR' ? Position.Right : Position.Bottom,
      targetPosition: rankdir === 'LR' ? Position.Left : Position.Top,
    };
  });
}

/** Grosor de una arista según su cantidad relativa (1,5 a 6 px). */
export function strokeFor(value: number, max: number): number {
  if (max <= 0 || value <= 0) return 1.5;
  return 1.5 + 4.5 * Math.sqrt(value / max);
}
