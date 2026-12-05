import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';
import type { Node, NodeProps } from '@xyflow/react';
import clsx from 'clsx';
import { User, Users } from 'lucide-react';

export type RoleNodeData = {
  label: string;
  color: string;
  /** Texto pequeño bajo el nombre (rol de la persona, n.º de módulos…) */
  caption?: string;
  /** Módulos u otras etiquetas cortas (mapa de roles) */
  chips?: string[];
  person?: boolean;
  dimmed?: boolean;
};
export type RoleFlowNode = Node<RoleNodeData, 'role'>;

const hidden = '!h-1 !w-1 !min-h-0 !min-w-0 !border-0 !bg-transparent';

/**
 * Nodo del mapa: tarjeta con franja del color del rol y el nombre siempre escrito.
 * Handles: arriba/abajo para el flujo principal; izquierda/derecha para el sentido contrario.
 */
function RoleNode({ data, selected }: NodeProps<RoleFlowNode>) {
  const Icon = data.person ? User : Users;
  return (
    <div
      className={clsx(
        'w-full overflow-hidden rounded-xl border bg-white text-left shadow-sm transition',
        selected ? 'border-accent ring-2 ring-primary-200' : 'border-slate-200',
        data.dimmed && 'opacity-40',
      )}
      style={{ borderTop: `4px solid ${data.color}` }}
    >
      <Handle type="target" position={Position.Top} id="t" className={hidden} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="b" className={hidden} isConnectable={false} />
      <Handle type="target" position={Position.Left} id="l" className={hidden} isConnectable={false} />
      <Handle type="source" position={Position.Right} id="r" className={hidden} isConnectable={false} />
      <div className="flex items-start gap-2 px-3 py-2">
        <span className="mt-0.5 rounded-md p-1" style={{ backgroundColor: `${data.color}1f`, color: data.color }}>
          <Icon className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-900">{data.label}</p>
          {data.caption && <p className="truncate text-xs text-slate-500">{data.caption}</p>}
        </div>
      </div>
      {data.chips && data.chips.length > 0 && (
        <div className="flex flex-wrap gap-1 border-t border-slate-100 px-3 py-2">
          {data.chips.map((c) => (
            <span key={c} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] leading-tight text-slate-600">
              {c}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default memo(RoleNode);
