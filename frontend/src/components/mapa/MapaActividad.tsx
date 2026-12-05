import { useEffect, useMemo, useRef, useState } from 'react';
import { Background, Controls, MarkerType, ReactFlow } from '@xyflow/react';
import type { Edge } from '@xyflow/react';
import { Activity, Clock, Network } from 'lucide-react';

import type { MapaActividadResp, UserRole } from '@/types';

import LeyendaMapa from './LeyendaMapa';
import { EDGE_COLOR, EDGE_HIGHLIGHT, ROLE_COLORS, layoutNodes, strokeFor } from './mapaTheme';
import RoleNode from './RoleNode';
import type { RoleFlowNode } from './RoleNode';

const nodeTypes = { role: RoleNode };
const SIZE = { width: 200, height: 58 };
const HIGHLIGHT_MS = 2500;

interface Par {
  origen: string;
  destino: string;
  cantidad: number;
  pendientes: number;
  tipos: { etiqueta: string; cantidad: number; pendientes: number }[];
}

interface Props {
  data: MapaActividadResp;
  roles: { id: UserRole; etiqueta: string }[];
  eventos: { id: string; etiqueta: string }[];
  enVivo: boolean;
}

export default function MapaActividad({ data, roles, eventos, enVivo }: Props) {
  const eventoLabel = useMemo(() => Object.fromEntries(eventos.map((e) => [e.id, e.etiqueta])), [eventos]);
  const rolLabel = useMemo(() => Object.fromEntries(roles.map((r) => [r.id, r.etiqueta])), [roles]);

  // Las aristas se agrupan por par origen→destino: una línea de eventos hechos y otra punteada de pendientes
  const pares = useMemo(() => {
    const m = new Map<string, Par>();
    for (const a of data.aristas) {
      const k = `${a.origen}>${a.destino}`;
      const p = m.get(k) ?? { origen: a.origen, destino: a.destino, cantidad: 0, pendientes: 0, tipos: [] };
      p.cantidad += a.cantidad;
      p.pendientes += a.pendientes;
      p.tipos.push({ etiqueta: a.etiqueta, cantidad: a.cantidad, pendientes: a.pendientes });
      m.set(k, p);
    }
    return [...m.values()];
  }, [data.aristas]);

  // En vivo: resaltar un momento los pares cuya cantidad subió desde la última actualización
  const previo = useRef<Map<string, number> | null>(null);
  const [nuevos, setNuevos] = useState<Set<string>>(new Set());
  useEffect(() => {
    const actual = new Map(pares.map((p) => [`${p.origen}>${p.destino}`, p.cantidad + p.pendientes]));
    const antes = previo.current;
    previo.current = actual;
    if (!enVivo || !antes) return;
    const subieron = new Set([...actual].filter(([k, v]) => v > (antes.get(k) ?? 0)).map(([k]) => k));
    if (subieron.size === 0) return;
    setNuevos(subieron);
    const t = window.setTimeout(() => setNuevos(new Set()), HIGHLIGHT_MS);
    return () => window.clearTimeout(t);
  }, [pares, enVivo]);

  const { nodes, edges } = useMemo(() => {
    const max = Math.max(0, ...pares.map((p) => p.cantidad));
    const claves = new Set(pares.map((p) => `${p.origen}>${p.destino}`));
    const edges: Edge[] = [];
    for (const p of pares) {
      const k = `${p.origen}>${p.destino}`;
      const reverse = claves.has(`${p.destino}>${p.origen}`) && p.origen > p.destino;
      const handles = { sourceHandle: reverse ? 'b' : 'r', targetHandle: reverse ? 't' : 'l' };
      const hot = nuevos.has(k);
      if (p.cantidad > 0) {
        const color = hot ? EDGE_HIGHLIGHT : EDGE_COLOR;
        edges.push({
          id: `${k}:hechos`,
          source: p.origen,
          target: p.destino,
          ...handles,
          animated: hot,
          label: p.tipos.filter((t) => t.cantidad).map((t) => `${t.etiqueta} ${t.cantidad}`).join(' · '),
          style: { stroke: color, strokeWidth: strokeFor(p.cantidad, max) },
          labelStyle: { fontSize: 11, fill: '#1f2937', fontWeight: 500 },
          labelBgStyle: { fill: '#ffffff', fillOpacity: 0.92 },
          labelBgPadding: [4, 2] as [number, number],
          labelBgBorderRadius: 4,
          // Tamaño fijo en píxeles: si no, la flecha crece con el grosor de la línea
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 18, height: 18, markerUnits: 'userSpaceOnUse' },
        });
      }
      if (p.pendientes > 0) {
        const color = hot ? EDGE_HIGHLIGHT : EDGE_COLOR;
        edges.push({
          id: `${k}:pendientes`,
          source: p.origen,
          target: p.destino,
          ...handles,
          type: 'smoothstep',
          animated: hot,
          label: `${p.pendientes} ${p.pendientes === 1 ? 'pendiente' : 'pendientes'}`,
          style: { stroke: color, strokeWidth: 1.5, strokeDasharray: '6 4' },
          labelStyle: { fontSize: 11, fill: '#92400e' },
          labelBgStyle: { fill: '#fffbeb', fillOpacity: 0.95 },
          labelBgPadding: [4, 2] as [number, number],
          labelBgBorderRadius: 4,
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16, markerUnits: 'userSpaceOnUse' },
        });
      }
    }
    const nodes: RoleFlowNode[] = data.nodos.map((n) => ({
      id: n.id,
      type: 'role',
      position: { x: 0, y: 0 },
      width: SIZE.width,
      data: {
        label: n.etiqueta,
        color: ROLE_COLORS[n.rol] ?? EDGE_COLOR,
        caption: n.tipo === 'persona' ? rolLabel[n.rol] : 'Rol',
        person: n.tipo === 'persona',
      },
    }));
    return { nodes: layoutNodes(nodes, edges, () => SIZE, 'LR'), edges };
  }, [pares, data.nodos, nuevos, rolLabel]);

  const nodoLabel = useMemo(() => Object.fromEntries(data.nodos.map((n) => [n.id, n.etiqueta])), [data.nodos]);
  const vacio = data.aristas.length === 0;
  const tipos = Object.entries(data.resumen.por_tipo);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <Activity className="h-5 w-5 text-primary-600" aria-hidden />
          <div>
            <p className="text-2xl font-semibold tabular-nums text-slate-900">{data.resumen.eventos}</p>
            <p className="text-xs text-slate-500">Interacciones en el período</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <Clock className="h-5 w-5 text-warning-600" aria-hidden />
          <div>
            <p className="text-2xl font-semibold tabular-nums text-slate-900">{data.resumen.pendientes}</p>
            <p className="text-xs text-slate-500">Pendientes por cerrar (hoy)</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <Network className="h-5 w-5 text-slate-500" aria-hidden />
          <div className="min-w-0 text-xs text-slate-600">
            {tipos.length === 0 ? (
              <p>Sin eventos por tipo</p>
            ) : (
              <ul className="space-y-0.5">
                {tipos.map(([t, n]) => (
                  <li key={t} className="flex justify-between gap-4">
                    <span>{eventoLabel[t] ?? t}</span>
                    <span className="tabular-nums text-slate-900">{n}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="relative h-[440px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 sm:h-[520px]">
        {vacio ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <Network className="h-8 w-8 text-slate-300" aria-hidden />
            <p className="font-medium text-slate-700">Aún no hay actividad en este período</p>
            <p className="max-w-md text-sm text-slate-500">
              Aquí aparecen los pedidos enviados y aprobados, los traslados confirmados, las recepciones y los incidentes, a medida
              que el laboratorio usa el sistema.
            </p>
          </div>
        ) : (
          <ReactFlow
            // Al cambiar los nodos (rol ↔ persona, filtros) se vuelve a encuadrar
            key={nodes.map((n) => n.id).join(',')}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: '10%' }}
            minZoom={0.3}
            maxZoom={1}
            nodesDraggable={false}
            nodesConnectable={false}
            proOptions={{ hideAttribution: true }}
            aria-label="Diagrama de actividad entre roles"
          >
            <Background gap={20} color="#e5e7eb" />
            <Controls showInteractive={false} position="bottom-right" />
          </ReactFlow>
        )}
      </div>
      <LeyendaMapa roles={roles.filter((r) => data.nodos.some((n) => n.rol === r.id))} mode="actividad" />

      {!vacio && (
        <details className="rounded-xl border border-slate-200 bg-white">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-800">Ver la actividad como tabla</summary>
          <div className="relative overflow-x-auto border-t border-slate-100">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Desde</th>
                  <th className="px-4 py-2 font-medium">Hacia</th>
                  <th className="px-4 py-2 font-medium">Tipo</th>
                  <th className="px-4 py-2 text-right font-medium">Eventos</th>
                  <th className="px-4 py-2 text-right font-medium">Pendientes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.aristas.map((a) => (
                  <tr key={`${a.origen}>${a.destino}>${a.tipo}`}>
                    <td className="px-4 py-2">{nodoLabel[a.origen]}</td>
                    <td className="px-4 py-2">{nodoLabel[a.destino]}</td>
                    <td className="px-4 py-2">{a.etiqueta}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{a.cantidad}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{a.pendientes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
