import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import {
  extractErrorMessage,
  type ManualOrderInput,
  type Order
} from '../../shared/types.ts';

interface ManualOrderModalProps {
  initialOrder?: Order | null;
  onClose: () => void;
  onSubmit: (input: ManualOrderInput, orderId?: string) => Promise<void>;
}

interface DraftSupply {
  clientKey: string;
  id?: string;
  detalle: string;
  cantidad: string;
}

function makeClientKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function todayDisplay(): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function ManualOrderModal({
  initialOrder,
  onClose,
  onSubmit
}: ManualOrderModalProps) {
  const isEditing = Boolean(initialOrder);
  const [razonSocial, setRazonSocial] = useState(initialOrder?.razonSocial ?? '');
  const [fecha, setFecha] = useState(initialOrder?.fecha || todayDisplay());
  const [numeroOrden, setNumeroOrden] = useState(initialOrder?.numeroOrden ?? '');
  const [descripcion, setDescripcion] = useState(initialOrder?.descripcion ?? '');
  const [insumos, setInsumos] = useState<DraftSupply[]>(
    initialOrder && initialOrder.insumos.length > 0
      ? initialOrder.insumos.map((i) => ({
          clientKey: i.id,
          id: i.id,
          detalle: i.detalle,
          cantidad: String(i.cantidadPedida)
        }))
      : [{ clientKey: makeClientKey(), detalle: '', cantidad: '1' }]
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  const handleAddRow = () => {
    setInsumos((prev) => [
      ...prev,
      { clientKey: makeClientKey(), detalle: '', cantidad: '1' }
    ]);
  };

  const handleRemoveRow = (clientKey: string) => {
    setInsumos((prev) => prev.filter((item) => item.clientKey !== clientKey));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (!razonSocial.trim()) {
      setError('Ingresá la Razón Social del proveedor.');
      return;
    }

    const parsedInsumos = insumos
      .map((row) => ({
        id: row.id,
        detalle: row.detalle.trim(),
        cantidadPedida: Number(row.cantidad.replace(',', '.')) || 0
      }))
      .filter((row) => row.detalle.length > 0);

    if (parsedInsumos.length === 0) {
      setError('Agregá al menos un insumo con su descripción.');
      return;
    }

    setSaving(true);
    try {
      await onSubmit(
        {
          razonSocial: razonSocial.trim(),
          fecha: fecha.trim(),
          numeroOrden: numeroOrden.trim(),
          descripcion: descripcion.trim(),
          insumos: parsedInsumos
        },
        initialOrder?.id
      );
      onClose();
    } catch (err) {
      setError(err ? extractErrorMessage(err) : 'No se pudo guardar el pedido.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-order-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h2 id="modal-order-title" className="text-lg font-bold text-slate-900">
            {isEditing ? 'Editar pedido' : 'Nuevo pedido manual'}
          </h2>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-6">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Razón Social *
            </label>
            <input
              type="text"
              autoFocus
              value={razonSocial}
              onChange={(e) => setRazonSocial(e.target.value)}
              placeholder="Ej: PROVEEDOR EJEMPLO S.A."
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Fecha (DD/MM/AAAA)
              </label>
              <input
                type="text"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                placeholder="06/11/2026"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Número de Orden (opcional)
              </label>
              <input
                type="text"
                value={numeroOrden}
                onChange={(e) => setNumeroOrden(e.target.value)}
                placeholder="Ej: 2026-000101"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Descripción / Detalles
            </label>
            <textarea
              rows={3}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Ej: Área solicitante, referencia o notas importantes"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">
                Insumos a retirar *
              </label>
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Agregar insumo
              </button>
            </div>

            <div className="space-y-2">
              {insumos.map((row) => (
                <div key={row.clientKey} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={row.detalle}
                    onChange={(e) => {
                      const val = e.target.value;
                      setInsumos((prev) =>
                        prev.map((item) =>
                          item.clientKey === row.clientKey
                            ? { ...item, detalle: val }
                            : item
                        )
                      );
                    }}
                    placeholder="Detalle del insumo"
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    value={row.cantidad}
                    onChange={(e) => {
                      const val = e.target.value;
                      setInsumos((prev) =>
                        prev.map((item) =>
                          item.clientKey === row.clientKey
                            ? { ...item, cantidad: val }
                            : item
                        )
                      );
                    }}
                    title="Cantidad a retirar"
                    className="w-24 rounded-xl border border-slate-300 px-3 py-2 text-center text-sm font-semibold text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                  {insumos.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveRow(row.clientKey)}
                      className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-blue-700 px-5 py-2 text-sm font-semibold text-white shadow-xs hover:bg-blue-800 disabled:opacity-60"
            >
              {saving
                ? 'Guardando...'
                : isEditing
                  ? 'Guardar cambios'
                  : 'Crear pedido'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
