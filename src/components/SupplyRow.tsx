import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, CheckCircle2, Minus, Plus, RotateCcw } from 'lucide-react';
import {
  formatQty,
  getRemainingQty,
  isSupplyComplete,
  type SupplyItem,
  type UpdateSupplyPayload
} from '../../shared/types.ts';

interface SupplyRowProps {
  orderId: string;
  item: SupplyItem;
  readOnly?: boolean;
  disabled?: boolean;
  onUpdateSupply: (payload: Omit<UpdateSupplyPayload, 'orderId' | 'itemId'>) => void;
}

export function SupplyRow({
  item,
  readOnly = false,
  disabled = false,
  onUpdateSupply
}: SupplyRowProps) {
  const complete = isSupplyComplete(item);
  const remaining = getRemainingQty(item);
  const isPartial = !complete && item.cantidadRetirada > 0;

  const [inputVal, setInputVal] = useState(formatQty(item.cantidadRetirada));
  const skipCommitRef = useRef(false);
  const prevDisabledRef = useRef(disabled);

  useEffect(() => {
    setInputVal(formatQty(item.cantidadRetirada));
  }, [item.cantidadRetirada]);

  useEffect(() => {
    if (prevDisabledRef.current && !disabled) {
      setInputVal(formatQty(item.cantidadRetirada));
    }
    prevDisabledRef.current = disabled;
  }, [disabled, item.cantidadRetirada]);

  const commitDirectValue = () => {
    if (skipCommitRef.current) {
      skipCommitRef.current = false;
      return;
    }

    const normalized = inputVal.replace(',', '.').trim();
    if (!normalized) {
      setInputVal(formatQty(item.cantidadRetirada));
      return;
    }
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setInputVal(formatQty(item.cantidadRetirada));
      return;
    }

    const clamped =
      item.cantidadPedida > 0 ? Math.min(item.cantidadPedida, parsed) : parsed;
    setInputVal(formatQty(clamped));

    if (Math.abs(clamped - item.cantidadRetirada) > 1e-6) {
      onUpdateSupply({ cantidadRetirada: clamped });
    }
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      skipCommitRef.current = true;
      setInputVal(formatQty(item.cantidadRetirada));
      e.currentTarget.blur();
    }
  };

  const rowSurface = complete
    ? 'border-emerald-200 bg-emerald-50 border-l-4 border-l-emerald-500'
    : isPartial
      ? 'border-amber-200 bg-amber-50/75 border-l-4 border-l-amber-400'
      : 'border-slate-200 bg-white border-l-4 border-l-slate-300';

  return (
    <div className={`rounded-xl border px-3.5 py-2.5 transition-colors ${rowSurface}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Detalle del insumo */}
        <div className="min-w-[210px] flex-1">
          <div className="flex items-start gap-2">
            {complete ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <span
                className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                  isPartial ? 'bg-amber-500' : 'bg-slate-300'
                }`}
              />
            )}
            <div>
              <p
                className={`text-sm font-medium leading-snug ${
                  complete ? 'text-emerald-950' : 'text-slate-900'
                }`}
              >
                {item.detalle}
              </p>

              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                {item.cantidadPedida > 0 ? (
                  <span className="text-slate-600">
                    A retirar:{' '}
                    <strong className="font-semibold text-slate-900 tabular-nums">
                      {formatQty(item.cantidadPedida)}
                    </strong>
                  </span>
                ) : (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                    Sin cantidad especificada
                  </span>
                )}

                {complete ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    <Check className="h-3 w-3" />
                    Completo
                  </span>
                ) : isPartial ? (
                  <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 tabular-nums">
                    Falta retirar: {formatQty(remaining)}
                  </span>
                ) : item.cantidadPedida > 0 ? (
                  <span className="text-slate-400">Sin retiros aún</span>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* Controles de retiro */}
        {readOnly ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800 tabular-nums">
            {item.cantidadPedida > 0 ? (
              <span>
                Retirado: {formatQty(item.cantidadRetirada)} / {formatQty(item.cantidadPedida)}
              </span>
            ) : (
              <span>Retirado ✓</span>
            )}
          </div>
        ) : item.cantidadPedida > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white shadow-xs">
              <button
                type="button"
                disabled={disabled || item.cantidadRetirada <= 0}
                onClick={() => onUpdateSupply({ addDelta: -1 })}
                title="Restar 1"
                className="flex h-8 w-8 items-center justify-center text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>

              <input
                type="text"
                inputMode="decimal"
                disabled={disabled}
                aria-label={`Cantidad retirada de ${item.detalle}`}
                value={inputVal}
                onChange={(e) => setInputVal(e.target.value)}
                onBlur={commitDirectValue}
                onKeyDown={handleInputKeyDown}
                className="h-8 w-16 border-x border-slate-200 px-1.5 text-center text-sm font-semibold text-slate-900 tabular-nums focus:bg-blue-50/40 focus:outline-none"
              />

              <button
                type="button"
                disabled={disabled || complete}
                onClick={() => onUpdateSupply({ addDelta: 1 })}
                title="Sumar 1"
                className="flex h-8 w-8 items-center justify-center text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {!complete ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onUpdateSupply({ cantidadRetirada: item.cantidadPedida })
                }
                title="Marcar este insumo como retirado por completo"
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                Todo
              </button>
            ) : (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onUpdateSupply({ cantidadRetirada: 0 })}
                title="Reiniciar retiro a 0"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 text-xs font-medium text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onUpdateSupply({ completadoManual: !complete })}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
              complete
                ? 'border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            <Check className="h-3.5 w-3.5" />
            {complete ? 'Retirado (desmarcar)' : 'Marcar retirado'}
          </button>
        )}
      </div>
    </div>
  );
}
