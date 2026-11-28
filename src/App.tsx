import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  ClipboardCheck,
  FilePlus2,
  Search,
  X
} from 'lucide-react';
import {
  extractErrorMessage,
  hasOrderPartialProgress,
  isOrderComplete,
  type ImportResult,
  type ManualOrderInput,
  type Order,
  type PdfBufferPayload,
  type UpdateSupplyPayload
} from '../shared/types.ts';
import { ConfirmModal } from './components/ConfirmModal.tsx';
import { DropOverlay } from './components/DropOverlay.tsx';
import { ManualOrderModal } from './components/ManualOrderModal.tsx';
import { OrderCard } from './components/OrderCard.tsx';
import { Sidebar, type ActiveTab } from './components/Sidebar.tsx';
import { ToastStack, type ToastItem } from './components/ToastStack.tsx';

type SortMode = 'antiguos' | 'recientes';

export default function App() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [busyOrderIds, setBusyOrderIds] = useState<Set<string>>(() => new Set());

  const [activeTab, setActiveTab] = useState<ActiveTab>('pendientes');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('antiguos');

  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [modalOrder, setModalOrder] = useState<Order | null | undefined>(
    undefined
  ); // undefined = cerrado, null = nuevo manual, Order = editar
  const [deleteTarget, setDeleteTarget] = useState<Order | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [autoStart, setAutoStart] = useState(false);
  const [autoStartSupported, setAutoStartSupported] = useState(false);
  const [autoStartBusy, setAutoStartBusy] = useState(false);

  const dragDepthRef = useRef(0);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  const dismissToast = useCallback((id: string) => {
    const existingTimer = toastTimersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>, timeoutMs = 5500) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => {
        const next = [...prev, { ...toast, id }];
        if (next.length <= 4) return next;
        const unpinnedIdx = next.findIndex((t) => !t.pinned);
        if (unpinnedIdx >= 0) {
          return next.filter((_, idx) => idx !== unpinnedIdx);
        }
        return next.slice(-4);
      });
      const timer = setTimeout(() => {
        dismissToast(id);
      }, timeoutMs);
      toastTimersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  const runSafe = useCallback(
    async <T,>(fn: () => Promise<T>, errorTitle: string): Promise<T | undefined> => {
      try {
        return await fn();
      } catch (err) {
        pushToast(
          {
            tone: 'error',
            title: errorTitle,
            description: extractErrorMessage(err)
          },
          7500
        );
        return undefined;
      }
    },
    [pushToast]
  );

  useEffect(() => {
    let active = true;
    window.api
      .listOrders()
      .then((loaded) => {
        if (active) {
          setOrders(loaded);
        }
      })
      .catch((err) => {
        if (active) {
          pushToast({
            tone: 'error',
            title: 'Error al cargar pedidos',
            description: extractErrorMessage(err)
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const unsubscribe = window.api.onOrdersChanged?.((updated) => {
      if (active) {
        setOrders(updated);
      }
    });

    window.api
      .getAutoStart?.()
      .then((status) => {
        if (active && status) {
          setAutoStart(status.openAtLogin);
          setAutoStartSupported(status.supported);
        }
      })
      .catch(() => {
        // Ignorar si la plataforma no soporta inicio automático
      });

    return () => {
      active = false;
      unsubscribe?.();
      for (const timer of toastTimersRef.current.values()) {
        clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, [pushToast]);

  const handleImportResult = useCallback(
    (result: ImportResult) => {
      setOrders(result.orders);

      if (result.imported.length > 0 && result.imported.length <= 3) {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          for (const ord of result.imported) {
            next.add(ord.id);
          }
          return next;
        });
      }

      if (result.imported.length > 0) {
        setActiveTab('pendientes');
        const dupMsg =
          result.duplicates.length > 0
            ? ` Se omitieron ${result.duplicates.length} duplicado(s).`
            : '';
        pushToast({
          tone: 'success',
          title:
            result.imported.length === 1
              ? '1 orden importada'
              : `${result.imported.length} órdenes importadas`,
          description:
            result.imported.length === 1
              ? `${result.imported[0].razonSocial} (archivada en Pendientes).${dupMsg}`
              : `Archivadas en Pendientes y listas para seguimiento.${dupMsg}`
        });
      } else if (result.duplicates.length > 0 && result.errors.length === 0) {
        pushToast({
          tone: 'info',
          title: 'Órdenes ya registradas',
          description: `Se omitieron ${result.duplicates.length} duplicado(s): ${result.duplicates.join(', ')}`
        });
      }

      if (result.warnings?.length > 0) {
        pushToast(
          {
            tone: 'warning',
            title: 'Aviso al archivar PDF',
            description: result.warnings.join(' | ')
          },
          7500
        );
      }

      if (result.errors.length > 0) {
        pushToast(
          {
            tone: 'error',
            title: `No se pudieron leer ${result.errors.length} archivo(s)`,
            description: result.errors
              .map((e) => `${e.fileName}: ${e.message}`)
              .join(' | ')
          },
          8000
        );
      }
    },
    [pushToast]
  );

  const handleImportFiles = async () => {
    setImporting(true);
    try {
      const result = await runSafe(
        () => window.api.importDialog(),
        'Error al importar PDFs'
      );
      if (
        result &&
        (result.imported.length > 0 ||
          result.duplicates.length > 0 ||
          result.warnings.length > 0 ||
          result.errors.length > 0)
      ) {
        handleImportResult(result);
      }
    } finally {
      setImporting(false);
    }
  };

  const handleOpenArchiveFolder = async () => {
    const res = await runSafe(
      () => window.api.openArchiveFolder(),
      'No se pudo abrir la carpeta'
    );
    if (res && !res.ok) {
      pushToast({
        tone: 'error',
        title: 'No se pudo abrir la carpeta',
        description: res.error
      });
    }
  };

  const handleToggleAutoStart = async (enabled: boolean) => {
    setAutoStartBusy(true);
    try {
      const next = await runSafe(
        () => window.api.setAutoStart(enabled),
        'No se pudo cambiar el inicio automático'
      );
      if (!next) return;
      setAutoStart(next.openAtLogin);
      setAutoStartSupported(next.supported);
      pushToast({
        tone: 'info',
        title: next.openAtLogin
          ? 'Se abrirá automáticamente al iniciar Windows'
          : 'Inicio automático con Windows desactivado'
      });
    } finally {
      setAutoStartBusy(false);
    }
  };

  // Drag & Drop global de PDFs sobre la ventana (siempre bloquea navegación externa)
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      if (!e.dataTransfer?.types.includes('Files')) return;
      dragDepthRef.current += 1;
      setIsDragging(true);
    };

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
    };

    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      if (!e.dataTransfer?.types.includes('Files')) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragging(false);
      }
    };

    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDragging(false);

      const files = Array.from(e.dataTransfer?.files ?? []).filter((f) =>
        f.name.toLowerCase().endsWith('.pdf')
      );
      if (files.length === 0) {
        if ((e.dataTransfer?.files?.length ?? 0) > 0) {
          pushToast({
            tone: 'warning',
            title: 'Formato no compatible',
            description: 'Solo se pueden importar archivos con extensión .pdf.'
          });
        }
        return;
      }

      setImporting(true);
      try {
        const paths: string[] = [];
        const fallbackBuffers: PdfBufferPayload[] = [];

        for (const file of files) {
          const resolvedPath = window.api.getPathForFile(file);
          if (resolvedPath) {
            paths.push(resolvedPath);
          } else {
            const buf = await file.arrayBuffer();
            fallbackBuffers.push({
              name: file.name,
              bytes: new Uint8Array(buf)
            });
          }
        }

        if (paths.length > 0) {
          const res = await runSafe(
            () => window.api.importFiles(paths),
            'Error al importar PDFs arrastrados'
          );
          if (res) handleImportResult(res);
        }
        if (fallbackBuffers.length > 0) {
          const res = await runSafe(
            () => window.api.importBuffers(fallbackBuffers),
            'Error al importar PDFs arrastrados'
          );
          if (res) handleImportResult(res);
        }
      } catch (err) {
        pushToast({
          tone: 'error',
          title: 'Error al leer los archivos soltados',
          description: extractErrorMessage(err)
        });
      } finally {
        setImporting(false);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleImportResult, pushToast, runSafe]);

  const toggleExpanded = (orderId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) {
        next.delete(orderId);
      } else {
        next.add(orderId);
      }
      return next;
    });
  };

  const handleUpdateSupply = async (
    orderId: string,
    itemId: string,
    partialPayload: Omit<UpdateSupplyPayload, 'orderId' | 'itemId'>
  ) => {
    setBusyOrderIds((prev) => new Set(prev).add(orderId));
    try {
      const result = await runSafe(
        () =>
          window.api.updateSupply({
            orderId,
            itemId,
            ...partialPayload
          }),
        'No se pudo actualizar el insumo'
      );
      if (!result) return;

      setOrders(result.orders);

      if (result.pdfWarning) {
        pushToast(
          {
            tone: 'warning',
            title: 'PDF en uso',
            description: result.pdfWarning
          },
          7000
        );
      }

      if (result.transitionedToCompleted) {
        const completedOrder = result.order;
        const prevItem = result.previousItemState;
        pushToast(
          {
            tone: 'success',
            pinned: true,
            title: 'Pedido completado',
            description: result.pdfWarning
              ? `${completedOrder.razonSocial} pasó a Registro.`
              : `${completedOrder.razonSocial} pasó a Registro y su PDF se archivó en Completados.`,
            actionLabel: 'Deshacer',
            onAction: async () => {
              const restored = await runSafe(
                () =>
                  window.api.undoCompletion(
                    completedOrder.id,
                    itemId,
                    prevItem
                  ),
                'No se pudo deshacer el completado'
              );
              if (!restored) return;
              setOrders(restored);
              setActiveTab('pendientes');
              setExpandedIds((prev) => new Set(prev).add(completedOrder.id));
            }
          },
          8000
        );
      }
    } finally {
      setBusyOrderIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
    }
  };

  const handleSaveManualOrEdit = async (
    input: ManualOrderInput,
    orderId?: string
  ) => {
    if (orderId) {
      const result = await window.api.updateOrder(orderId, input);
      setOrders(result.orders);
      if (result.pdfWarning) {
        pushToast({
          tone: 'warning',
          title: 'PDF en uso',
          description: result.pdfWarning
        });
      }
      if (result.transitionedToCompleted) {
        pushToast({
          tone: 'success',
          title: 'Pedido actualizado y completado',
          description: `${input.razonSocial} pasó a Registro.`
        });
      } else {
        pushToast({
          tone: 'success',
          title: 'Pedido actualizado',
          description: input.razonSocial
        });
      }
    } else {
      const created = await window.api.createManualOrder(input);
      setOrders(created);
      if (created[0]) {
        setExpandedIds((prev) => new Set(prev).add(created[0].id));
      }
      setActiveTab('pendientes');
      pushToast({
        tone: 'success',
        title: 'Pedido creado',
        description: input.razonSocial
      });
    }
  };

  const handleReopenOrder = async (order: Order) => {
    const updated = await runSafe(
      () => window.api.reopenOrder(order.id),
      'No se pudo devolver el pedido a Pendientes'
    );
    if (!updated) return;
    setOrders(updated);
    setActiveTab('pendientes');
    setExpandedIds((prev) => new Set(prev).add(order.id));
    pushToast({
      tone: 'info',
      title: 'Pedido devuelto a Pendientes',
      description: isOrderComplete(order)
        ? 'Podés ajustar las cantidades retiradas.'
        : order.razonSocial
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    const updated = await runSafe(
      () => window.api.deleteOrder(target.id),
      'No se pudo eliminar el pedido'
    );
    if (!updated) return;
    setOrders(updated);
    pushToast({
      tone: 'info',
      title: 'Pedido eliminado',
      description: target.razonSocial
    });
  };

  const handleOpenPdf = async (order: Order) => {
    const res = await runSafe(
      () => window.api.openPdf(order.id),
      'No se pudo abrir el PDF'
    );
    if (res && !res.ok) {
      pushToast({
        tone: 'warning',
        title: 'No se pudo abrir el PDF',
        description: res.error
      });
    }
  };

  const pendingOrders = useMemo(
    () => orders.filter((o) => o.status === 'pendiente'),
    [orders]
  );

  const completedOrders = useMemo(
    () => orders.filter((o) => o.status === 'completado'),
    [orders]
  );

  const partialOrdersCount = useMemo(
    () => pendingOrders.filter(hasOrderPartialProgress).length,
    [pendingOrders]
  );

  const visibleOrders = useMemo(() => {
    const base = activeTab === 'pendientes' ? pendingOrders : completedOrders;
    const q = searchQuery.trim().toLowerCase();

    const filtered = base.filter((order) => {
      if (!q) return true;
      const inHeader =
        order.razonSocial.toLowerCase().includes(q) ||
        order.descripcion.toLowerCase().includes(q) ||
        order.numeroOrden.toLowerCase().includes(q) ||
        order.fecha.toLowerCase().includes(q);
      if (inHeader) return true;
      return order.insumos.some((i) => i.detalle.toLowerCase().includes(q));
    });

    if (activeTab === 'registro') {
      return [...filtered].sort((a, b) =>
        (b.completedAt ?? b.createdAt).localeCompare(
          a.completedAt ?? a.createdAt
        )
      );
    }

    return [...filtered].sort((a, b) => {
      const keyA = a.fechaIso || a.createdAt;
      const keyB = b.fechaIso || b.createdAt;
      if (sortMode === 'antiguos') {
        return keyA.localeCompare(keyB);
      }
      return keyB.localeCompare(keyA);
    });
  }, [activeTab, pendingOrders, completedOrders, searchQuery, sortMode]);

  return (
    <div className="flex h-screen overflow-hidden bg-[#F6F7F9] text-slate-900">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        pendingCount={pendingOrders.length}
        partialCount={partialOrdersCount}
        completedCount={completedOrders.length}
        importing={importing}
        onImportFiles={handleImportFiles}
        onOpenArchiveFolder={handleOpenArchiveFolder}
        onCreateManual={() => setModalOrder(null)}
        autoStart={autoStart}
        autoStartSupported={autoStartSupported}
        autoStartBusy={autoStartBusy}
        onToggleAutoStart={handleToggleAutoStart}
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Cabecera de vista + barra de búsqueda y orden */}
        <header className="border-b border-slate-200 bg-white px-6 py-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              {activeTab === 'pendientes'
                ? 'Pedidos por retirar'
                : 'Registro de pedidos completos'}
            </h2>
            <p className="text-xs text-slate-500">
              {activeTab === 'pendientes'
                ? 'Hacé clic en un pedido para desplegar sus insumos y anotar las cantidades retiradas.'
                : 'Historial de órdenes retiradas por completo. Se conservan durante 3 meses antes de borrarse.'}
            </p>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por razón social, descripción, N° orden o insumo..."
                className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pr-8 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {activeTab === 'pendientes' && (
              <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
                <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />
                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  aria-label="Ordenar pedidos"
                  className="bg-transparent font-medium focus:outline-none"
                >
                  <option value="antiguos">Más antiguos primero</option>
                  <option value="recientes">Más recientes primero</option>
                </select>
              </div>
            )}
          </div>
        </header>

        {/* Listado de pedidos */}
        <section className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <div className="flex h-64 items-center justify-center text-sm text-slate-500">
              Cargando pedidos...
            </div>
          ) : visibleOrders.length === 0 ? (
            <div className="mx-auto mt-8 flex max-w-md flex-col items-center rounded-3xl border border-dashed border-slate-300 bg-white px-8 py-12 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                {activeTab === 'pendientes' ? (
                  <ClipboardCheck className="h-6 w-6" />
                ) : (
                  <Archive className="h-6 w-6" />
                )}
              </div>
              <h3 className="text-base font-bold text-slate-900">
                {searchQuery
                  ? 'No hay pedidos que coincidan con la búsqueda'
                  : activeTab === 'pendientes'
                    ? 'No tenés pedidos pendientes'
                    : 'El registro está vacío'}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
                {searchQuery
                  ? 'Probá limpiando el buscador.'
                  : activeTab === 'pendientes'
                    ? 'Importá una o varias órdenes en PDF usando el botón de abajo, o arrastrá los PDFs directamente dentro de esta ventana.'
                    : 'Cuando completes todos los insumos de un pedido pendiente, aparecerá aquí automáticamente durante 3 meses.'}
              </p>

              {activeTab === 'pendientes' && !searchQuery && (
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleImportFiles}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <FilePlus2 className="h-4 w-4" />
                  {importing ? 'Importando...' : 'Importar órdenes PDF'}
                </button>
              )}
            </div>
          ) : (
            <div className="mx-auto max-w-5xl space-y-3">
              {visibleOrders.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  expanded={expandedIds.has(order.id)}
                  busy={busyOrderIds.has(order.id)}
                  onToggleExpand={() => toggleExpanded(order.id)}
                  onUpdateSupply={(itemId, payload) =>
                    handleUpdateSupply(order.id, itemId, payload)
                  }
                  onOpenPdf={() => handleOpenPdf(order)}
                  onEdit={() => setModalOrder(order)}
                  onReopen={() => handleReopenOrder(order)}
                  onDelete={() => setDeleteTarget(order)}
                />
              ))}
            </div>
          )}
        </section>
      </main>

      <DropOverlay visible={isDragging} />

      {modalOrder !== undefined && (
        <ManualOrderModal
          initialOrder={modalOrder}
          onClose={() => setModalOrder(undefined)}
          onSubmit={handleSaveManualOrEdit}
        />
      )}

      {deleteTarget && (
        <ConfirmModal
          title="Eliminar pedido"
          message={`¿Seguro que querés eliminar el pedido de "${deleteTarget.razonSocial}"${
            deleteTarget.numeroOrden ? ` (Orden ${deleteTarget.numeroOrden})` : ''
          }?${
            deleteTarget.storedPdfFile
              ? ' También se eliminará el archivo PDF archivado.'
              : ''
          } Esta acción no se puede deshacer.`}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
        />
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
