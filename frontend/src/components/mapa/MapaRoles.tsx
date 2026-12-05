import { useMemo, useState } from 'react';
import { Background, Controls, MarkerType, ReactFlow } from '@xyflow/react';
import type { Edge } from '@xyflow/react';
import { ArrowRight } from 'lucide-react';

import type { MapaRolesResp, UserRole } from '@/types';

import LeyendaMapa from './LeyendaMapa';
import { EDGE_COLOR, EDGE_HIGHLIGHT, EDGE_PLANNED, ROLE_COLORS, layoutNodes } from './mapaTheme';
import RoleNode from './RoleNode';
import type { RoleFlowNode } from './RoleNode';

const nodeTypes = { role: RoleNode };
const SIZE = { width: 210, height: 58 };

export default function MapaRoles({ data }: { data: MapaRolesResp }) {
  const [planeados, setPlaneados] = useState(true);
  const [sel, setSel] = useState<UserRole | null>(null);
  const modulo = useMemo(() => Object.fromEntries(data.modulos.map((m) => [m.id, m.etiqueta])), [data.modulos]);
  const rolLabel = useMemo(() => Object.fromEntries(data.roles.map((r) => [r.id, r.etiqueta])), [data.roles]);
  const flujos = useMemo(() => data.flujos.filter((f) => planeados || f.estado === 'activo'), [data.flujos, planeados]);

  const { nodes, edges } = useMemo(() => {
    // Una arista por par origen→destino y estado; las acciones se juntan en la etiqueta
    const grupos = new Map<string, { origen: UserRole; destino: UserRole; estado: string; acciones: string[] }>();
    for (const f of flujos) {
      const k = `${f.origen}>${f.destino}>${f.estado}`;
      const g = grupos.get(k) ?? { origen: f.origen, destino: f.destino, estado: f.estado, acciones: [] };
      if (!g.acciones.includes(f.accion)) g.acciones.push(f.accion);
      grupos.set(k, g);
    }
    const pares = new Set([...grupos.values()].map((g) => `${g.origen}>${g.destino}`));
    const edges: Edge[] = [...grupos.entries()].map(([k, g]) => {
      const planned = g.estado === 'planeado';
      const reverse = pares.has(`${g.destino}>${g.origen}`) && g.origen > g.destino;
      const active = sel != null && (g.origen === sel || g.destino === sel);
      const color = active ? EDGE_HIGHLIGHT : planned ? EDGE_PLANNED : EDGE_COLOR;
      return {
        id: k,
        source: `rol:${g.origen}`,
        target: `rol:${g.destino}`,
        sourceHandle: reverse ? 'r' : 'b',
        targetHandle: reverse ? 'l' : 't',
        // Con todo el mapa a la vista las etiquetas se encimarían: salen al tocar un rol
        label: active ? g.acciones.join(' · ') : undefined,
        style: { stroke: color, strokeWidth: active ? 2.5 : 1.5, strokeDasharray: planned ? '6 4' : undefined, opacity: sel && !active ? 0.25 : 1 },
        labelStyle: { fontSize: 11, fill: '#374151' },
        labelBgStyle: { fill: '#ffffff', fillOpacity: sel && !active ? 0.4 : 0.92 },
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 4,
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      };
    });
    const conectados = new Set(flujos.filter((f) => f.origen === sel || f.destino === sel).flatMap((f) => [f.origen, f.destino]));
    const nodes: RoleFlowNode[] = data.roles.map((r) => ({
      id: `rol:${r.id}`,
      type: 'role',
      position: { x: 0, y: 0 },
      width: SIZE.width,
      selected: r.id === sel,
      data: {
        label: r.etiqueta,
        color: ROLE_COLORS[r.id],
        caption: `${r.modulos.length} ${r.modulos.length === 1 ? 'módulo' : 'módulos'}`,
        dimmed: sel != null && r.id !== sel && !conectados.has(r.id),
      },
    }));
    return { nodes: layoutNodes(nodes, edges, () => SIZE), edges };
  }, [data.roles, flujos, sel]);

  const rol = sel ? data.roles.find((r) => r.id === sel) : null;
  const salen = flujos.filter((f) => f.origen === sel);
  const llegan = flujos.filter((f) => f.destino === sel);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="relative h-[460px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 sm:h-[540px]">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: '8%' }}
            minZoom={0.3}
            maxZoom={1.5}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            onNodeClick={(_, n) => setSel((s) => (s === n.id.slice(4) ? null : (n.id.slice(4) as UserRole)))}
            onPaneClick={() => setSel(null)}
            proOptions={{ hideAttribution: true }}
            aria-label="Diagrama de roles y flujos"
          >
            <Background gap={20} color="#e5e7eb" />
            <Controls showInteractive={false} position="bottom-right" />
          </ReactFlow>
          <label className="absolute left-3 top-3 flex items-center gap-2 rounded-lg bg-white/90 px-3 py-1.5 text-xs text-slate-700 shadow-sm ring-1 ring-slate-200">
            <input type="checkbox" checked={planeados} onChange={(e) => setPlaneados(e.target.checked)} />
            Mostrar flujos planeados
          </label>
        </div>

        <aside className="rounded-xl border border-slate-200 bg-white p-4 text-sm" aria-live="polite">
          {!rol ? (
            <p className="text-slate-500">Toca un rol del diagrama para ver a qué módulos entra y con quién se relaciona.</p>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: ROLE_COLORS[rol.id] }} aria-hidden />
                <h3 className="font-semibold text-slate-900">{rol.etiqueta}</h3>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-500">Módulos ({rol.modulos.length})</p>
                <div className="flex flex-wrap gap-1">
                  {rol.modulos.map((m) => (
                    <span key={m} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
                      {modulo[m] ?? m}
                    </span>
                  ))}
                </div>
              </div>
              {[
                { titulo: 'Lo que hace hacia otros', lista: salen, otro: (f: (typeof salen)[number]) => f.destino },
                { titulo: 'Lo que recibe de otros', lista: llegan, otro: (f: (typeof salen)[number]) => f.origen },
              ].map(({ titulo, lista, otro }) => (
                <div key={titulo}>
                  <p className="mb-1.5 text-xs font-medium text-slate-500">{titulo}</p>
                  {lista.length === 0 ? (
                    <p className="text-xs text-slate-400">Ninguno declarado</p>
                  ) : (
                    <ul className="space-y-2">
                      {lista.map((f, i) => (
                        <li key={i} className="text-xs">
                          <p className="font-medium text-slate-800">
                            {f.accion} <ArrowRight className="inline h-3 w-3" aria-hidden /> {rolLabel[otro(f)]}
                            {f.estado === 'planeado' && <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] text-slate-500">planeado</span>}
                          </p>
                          <p className="text-slate-500">
                            {modulo[f.modulo]}: {f.descripcion}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
      <LeyendaMapa roles={data.roles} mode="roles" />

      <details className="rounded-xl border border-slate-200 bg-white">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-800">Ver los flujos como tabla ({flujos.length})</summary>
        <div className="relative overflow-x-auto border-t border-slate-100">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Quién</th>
                <th className="px-4 py-2 font-medium">Hacia</th>
                <th className="px-4 py-2 font-medium">Módulo</th>
                <th className="px-4 py-2 font-medium">Acción</th>
                <th className="hidden px-4 py-2 font-medium md:table-cell">Descripción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {flujos.map((f, i) => (
                <tr key={i} className={f.estado === 'planeado' ? 'text-slate-500' : undefined}>
                  <td className="px-4 py-2">{rolLabel[f.origen]}</td>
                  <td className="px-4 py-2">{rolLabel[f.destino]}</td>
                  <td className="px-4 py-2">{modulo[f.modulo]}</td>
                  <td className="px-4 py-2">
                    {f.accion}
                    {f.estado === 'planeado' && ' (planeado)'}
                  </td>
                  <td className="hidden px-4 py-2 text-slate-500 md:table-cell">{f.descripcion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
