import {
  Calendar,
  ChevronDown,
  ChevronUp,
  FileText,
  Hash,
  Pencil,
  RotateCcw,
  Trash2
} from 'lucide-react';
import {
  daysUntilExpiry,
  hasOrderPartialProgress,
  isSupplyComplete,
  type Order,
  type UpdateSupplyPayload
} from '../../shared/types.ts';
import { SupplyRow } from './SupplyRow.tsx';

interface OrderCardProps {
  order: Order;
  expanded: boolean;
  busy?: boolean;
  onToggleExpand: () => void;
  onUpdateSupply: (
    itemId: string,
    payload: Omit<UpdateSupplyPayload, 'orderId' | 'itemId'>
  ) => void;
  onOpenPdf: () => void;
  onEdit: () => void;
  onReopen: () => void;
  onDelete: () => void;
}

function formatIsoDateShort(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function OrderCard({
  order,
  expanded,
  busy = false,
  onToggleExpand,
  onUpdateSupply,
  onOpenPdf,
  onEdit,
  onReopen,
  onDelete
}: OrderCardProps) {
  const totalItems = order.insumos.length;
  const completedItems = order.insumos.filter(isSupplyComplete).length;
  const hasPartial =
    order.status === 'pendiente' && hasOrderPartialProgress(order);

  const progressPct =
    totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0;

  const isCompletedView = order.status === 'completado';
  const remainingDays = isCompletedView ? daysUntilExpiry(order.expiresAt) : 0;

  const leftStripClass = isCompletedView
    ? 'border-l-emerald-500'
    : hasPartial
      ? 'border-l-amber-500'
      : 'border-l-blue-600';

  const mentionsRetirado = /\bretirad[oa]\b/i.test(order.descripcion);
  const singleLineDesc = order.descripcion.replace(/\s*\n\s*/g, ' · ');

  return (
    <article
      className={`overflow-hidden rounded-2xl border border-slate-200 border-l-4 bg-white shadow-xs transition hover:border-slate-300 ${leftStripClass}`}
    >
      {/* Cabecera clickeable (Acordeón) */}
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        className="flex w-full items-start justify-between gap-4 px-5 py-4 text-left transition hover:bg-slate-50/70"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-bold text-slate-900">
              {order.razonSocial}
            </span>

            {order.fecha && (
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                <Calendar className="h-3 w-3 text-slate-500" />
                {order.fecha}
              </span>
            )}

            {order.numeroOrden && (
              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-500">
                <Hash className="h-3 w-3 text-slate-400" />
                {order.numeroOrden}
              </span>
            )}

            {mentionsRetirado && !isCompletedView && (
              <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 ring-1 ring-sky-200">
                Descripción indica RETIRADO
              </span>
            )}
          </div>

          {!expanded && singleLineDesc && (
            <p className="mt-1.5 truncate text-sm text-slate-600">
              {singleLineDesc}
            </p>
          )}
        </div>

        {/* Estado y progreso */}
        <div className="flex shrink-0 items-center gap-3.5">
          <div className="text-right">
            {isCompletedView ? (
              <div className="space-y-0.5">
                <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                  Completo ({completedItems}/{totalItems})
                </span>
                <p className="text-[11px] text-slate-500">
                  Completado {formatIsoDateShort(order.completedAt)} · Se borra en{' '}
                  <strong className="font-semibold text-slate-700">
                    {remainingDays} {remainingDays === 1 ? 'día' : 'días'}
                  </strong>
                </p>
              </div>
            ) : (
              <div className="w-36 space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={`font-semibold ${
                      hasPartial ? 'text-amber-700' : 'text-slate-600'
                    }`}
                  >
                    {hasPartial ? 'Parcial' : 'Pendiente'}
                  </span>
                  <span className="font-semibold text-slate-700 tabular-nums">
                    {completedItems}/{totalItems} insumos
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all ${
                      hasPartial ? 'bg-amber-500' : 'bg-blue-600'
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            {expanded ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </div>
        </div>
      </button>

      {/* Panel desplegado con descripción completa + insumos */}
      {expanded && (
        <div className="border-t border-slate-100 bg-slate-50/50 px-5 py-4">
          {order.descripcion && (
            <div className="mb-4 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
              <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                Descripción / Detalles
              </p>
              <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-800">
                {order.descripcion}
              </p>
            </div>
          )}

          <div className="mb-2 flex items-center justify-between px-1">
            <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Insumos del pedido ({totalItems})
            </h3>
            {!isCompletedView && (
              <span className="text-xs text-slate-400">
                Al completar todos los insumos, el pedido pasa a Registro
              </span>
            )}
          </div>

          <div className="space-y-2">
            {order.insumos.map((item) => (
              <SupplyRow
                key={item.id}
                orderId={order.id}
                item={item}
                readOnly={isCompletedView}
                disabled={busy}
                onUpdateSupply={(payload) => onUpdateSupply(item.id, payload)}
              />
            ))}
          </div>

          {/* Barra de acciones del pedido */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              {order.storedPdfFile && (
                <button
                  type="button"
                  onClick={onOpenPdf}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                >
                  <FileText className="h-3.5 w-3.5 text-slate-500" />
                  Ver PDF original
                </button>
              )}

              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
              >
                <Pencil className="h-3.5 w-3.5 text-slate-500" />
                Editar
              </button>

              {isCompletedView && (
                <button
                  type="button"
                  onClick={onReopen}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 transition hover:bg-amber-100"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Devolver a Pendientes
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onDelete}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Eliminar
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
