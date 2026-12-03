import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Inbox, Loader2 } from 'lucide-react';

import SearchInput from './SearchInput';

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Valor para ordenar; si se define, la columna es ordenable */
  sortValue?: (row: T) => string | number | null;
  align?: 'left' | 'right' | 'center';
  className?: string;
  /** Ocultar en pantallas pequeñas */
  hideOnMobile?: boolean;
}

interface ServerPagination {
  page: number;
  pages: number;
  total: number;
  onPageChange: (page: number) => void;
}

interface DataTableProps<T> {
  data: T[] | undefined;
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  loading?: boolean;
  emptyMessage?: string;
  /** Paginación del servidor. Sin ella, la tabla pagina localmente con `pageSize`. */
  pagination?: ServerPagination;
  pageSize?: number;
  /** Búsqueda local sobre los datos cargados (solo sin paginación del servidor) */
  searchText?: (row: T) => string;
  searchPlaceholder?: string;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string | undefined;
  /** Controles extra a la derecha de la búsqueda (filtros, botones) */
  toolbar?: ReactNode;
  /** Texto inicial de la búsqueda local (p. ej. desde ?q= en la URL) */
  initialSearch?: string;
  /** Opciones del selector de filas por página (solo paginación local) */
  pageSizeOptions?: number[];
  /** Sin tarjeta propia (cuando la tabla ya va dentro de una) */
  bare?: boolean;
}

/** Páginas a mostrar: 1 … 4 5 6 … 12 */
function pageWindow(page: number, pages: number): (number | '…')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | '…')[] = [1];
  const from = Math.max(2, page - 1);
  const to = Math.min(pages - 1, page + 1);
  if (from > 2) out.push('…');
  for (let i = from; i <= to; i++) out.push(i);
  if (to < pages - 1) out.push('…');
  out.push(pages);
  return out;
}

type SortState = { key: string; dir: 'asc' | 'desc' } | null;

const alignClass = { left: 'text-left', right: 'text-right', center: 'text-center' };

export default function DataTable<T>({
  data,
  columns,
  rowKey,
  loading = false,
  emptyMessage = 'No hay registros para mostrar',
  pagination,
  pageSize = 15,
  searchText,
  searchPlaceholder = 'Buscar en la tabla…',
  onRowClick,
  rowClassName,
  toolbar,
  initialSearch = '',
  pageSizeOptions = [10, 15, 25, 50],
  bare = false,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<SortState>(null);
  const [localPage, setLocalPage] = useState(1);
  const [query, setQuery] = useState(initialSearch);
  const [perPage, setPerPage] = useState(pageSize);

  const rows = useMemo(() => {
    let result = data ?? [];
    if (searchText && query && !pagination) {
      const q = query.toLocaleLowerCase('es');
      result = result.filter((row) => searchText(row).toLocaleLowerCase('es').includes(q));
    }
    const column = sort && columns.find((c) => c.key === sort.key);
    if (sort && column?.sortValue) {
      const get = column.sortValue;
      const factor = sort.dir === 'asc' ? 1 : -1;
      result = [...result].sort((a, b) => {
        const va = get(a);
        const vb = get(b);
        if (va == null) return 1;
        if (vb == null) return -1;
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * factor;
        return String(va).localeCompare(String(vb), 'es') * factor;
      });
    }
    return result;
  }, [data, query, searchText, pagination, sort, columns]);

  const localPages = Math.max(1, Math.ceil(rows.length / perPage));
  const currentLocalPage = Math.min(localPage, localPages);
  const visibleRows = pagination ? rows : rows.slice((currentLocalPage - 1) * perPage, currentLocalPage * perPage);

  const page = pagination?.page ?? currentLocalPage;
  const pages = pagination ? Math.max(1, pagination.pages) : localPages;
  const total = pagination?.total ?? rows.length;
  const goTo = (p: number) => (pagination ? pagination.onPageChange(p) : setLocalPage(p));

  const toggleSort = (key: string) =>
    setSort((prev) => (prev?.key !== key ? { key, dir: 'asc' } : prev.dir === 'asc' ? { key, dir: 'desc' } : null));

  const showSearch = !!searchText && !pagination;
  // "Mostrando a a b de N": con paginación del servidor se deduce del tamaño de la página actual
  const firstShown = !visibleRows.length
    ? 0
    : pagination
      ? page < pages
        ? (page - 1) * visibleRows.length + 1
        : total - visibleRows.length + 1
      : (currentLocalPage - 1) * perPage + 1;
  const lastShown = firstShown ? firstShown + visibleRows.length - 1 : 0;
  const sizeChoices = Array.from(new Set([...pageSizeOptions, pageSize])).sort((a, b) => a - b);

  return (
    <div className={clsx(!bare && 'card', 'overflow-hidden')}>
      {(showSearch || toolbar) && (
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:flex-wrap sm:items-center">
          {showSearch && (
            <div className="sm:w-72">
              <SearchInput
                value={query}
                onChange={(v) => {
                  setQuery(v);
                  setLocalPage(1);
                }}
                placeholder={searchPlaceholder}
              />
            </div>
          )}
          {toolbar}
        </div>
      )}

      {/* relative: contiene los textos sr-only (absolutos) de los botones para que no desborden la página */}
      <div className="relative overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-100 text-sm">
          <thead className="bg-slate-50">
            <tr>
              {columns.map((col) => {
                const active = sort?.key === col.key;
                const SortIcon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    className={clsx(
                      'whitespace-nowrap px-4 py-3 text-xs font-semibold uppercase tracking-wider text-muted',
                      alignClass[col.align ?? 'left'],
                      col.hideOnMobile && 'hidden md:table-cell',
                    )}
                  >
                    {col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 uppercase hover:text-slate-800"
                      >
                        {col.header}
                        <SortIcon className={clsx('h-3.5 w-3.5', !active && 'opacity-40')} aria-hidden />
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {loading && !data ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-12 text-center text-slate-500">
                  <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-primary-500" aria-hidden />
                  Cargando…
                </td>
              </tr>
            ) : visibleRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-12 text-center text-slate-500">
                  <Inbox className="mx-auto mb-2 h-8 w-8 text-slate-300" aria-hidden />
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={clsx(
                    'transition-colors duration-150 hover:bg-slate-50',
                    onRowClick && 'cursor-pointer',
                    rowClassName?.(row),
                  )}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={clsx(
                        'px-4 py-3 align-middle text-ink',
                        alignClass[col.align ?? 'left'],
                        col.hideOnMobile && 'hidden md:table-cell',
                        col.className,
                      )}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {total > 0 && (
        <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm text-muted sm:flex-row">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span>
              Mostrando {firstShown.toLocaleString('es-CO')} a {lastShown.toLocaleString('es-CO')} de {total.toLocaleString('es-CO')}{' '}
              {total === 1 ? 'registro' : 'registros'}
              {loading && data && <Loader2 className="ml-2 inline h-4 w-4 animate-spin text-primary-500" aria-label="Actualizando" />}
            </span>
            {!pagination && rows.length > sizeChoices[0] && (
              <label className="inline-flex items-center gap-2">
                <span className="text-xs">Filas por página</span>
                <select
                  className="rounded-lg border border-line bg-white px-2 py-1 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  value={perPage}
                  onChange={(e) => {
                    setPerPage(Number(e.target.value));
                    setLocalPage(1);
                  }}
                >
                  {sizeChoices.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {pages > 1 && (
            <nav className="flex items-center gap-1" aria-label="Paginación">
              <button type="button" className="btn-icon" onClick={() => goTo(page - 1)} disabled={page <= 1} aria-label="Página anterior" title="Anterior">
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
              {pageWindow(page, pages).map((n, i) =>
                n === '…' ? (
                  <span key={`gap-${i}`} className="px-1 text-slate-400" aria-hidden>
                    …
                  </span>
                ) : (
                  <button
                    key={n}
                    type="button"
                    onClick={() => goTo(n)}
                    aria-current={n === page ? 'page' : undefined}
                    className={clsx(
                      'h-8 min-w-[2rem] rounded-lg px-2 text-xs font-semibold tabular-nums transition-colors duration-150',
                      n === page ? 'bg-accent text-white' : 'text-muted hover:bg-slate-100 hover:text-ink',
                    )}
                  >
                    {n}
                  </button>
                ),
              )}
              <button type="button" className="btn-icon" onClick={() => goTo(page + 1)} disabled={page >= pages} aria-label="Página siguiente" title="Siguiente">
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </nav>
          )}
        </div>
      )}
    </div>
  );
}
