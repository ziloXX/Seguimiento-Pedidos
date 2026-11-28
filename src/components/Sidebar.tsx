import {
  Archive,
  ClipboardList,
  Clock,
  FilePlus2,
  FolderOpen,
  PackageCheck,
  Plus
} from 'lucide-react';

export type ActiveTab = 'pendientes' | 'registro';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  pendingCount: number;
  partialCount: number;
  completedCount: number;
  importing: boolean;
  onImportFiles: () => void;
  onOpenArchiveFolder: () => void;
  onCreateManual: () => void;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  pendingCount,
  partialCount,
  completedCount,
  importing,
  onImportFiles,
  onOpenArchiveFolder,
  onCreateManual
}: SidebarProps) {
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-5 py-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-700 text-white shadow-sm">
            <PackageCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold leading-tight text-slate-900">
              Seguidor de Pedidos
            </h1>
            <p className="text-xs text-slate-500">Órdenes de Provisión</p>
          </div>
        </div>
      </div>

      <div className="space-y-2 border-b border-slate-100 p-4">
        <button
          type="button"
          onClick={onImportFiles}
          disabled={importing}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-3.5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <FilePlus2 className="h-4 w-4" />
          {importing ? 'Importando...' : 'Importar PDFs'}
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenArchiveFolder}
            title="Abrir carpeta de órdenes (Pendientes y Completados)"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-100"
          >
            <FolderOpen className="h-3.5 w-3.5 text-slate-500" />
            Abrir carpeta
          </button>

          <button
            type="button"
            onClick={onCreateManual}
            title="Cargar un pedido manual sin PDF"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-100"
          >
            <Plus className="h-3.5 w-3.5 text-slate-500" />
            Manual
          </button>
        </div>
      </div>

      <nav className="flex-1 space-y-1 p-3" aria-label="Vistas principales">
        <button
          type="button"
          onClick={() => onSelectTab('pendientes')}
          className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
            activeTab === 'pendientes'
              ? 'bg-blue-50 text-blue-800 ring-1 ring-blue-200'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <ClipboardList
              className={`h-4 w-4 ${
                activeTab === 'pendientes' ? 'text-blue-700' : 'text-slate-400'
              }`}
            />
            <span>
              <span className="block leading-tight">Pendientes</span>
              {partialCount > 0 && (
                <span className="mt-0.5 block text-[11px] font-normal text-amber-700">
                  {partialCount} {partialCount === 1 ? 'parcial' : 'parciales'}
                </span>
              )}
            </span>
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
              activeTab === 'pendientes'
                ? 'bg-blue-700 text-white'
                : 'bg-slate-200 text-slate-700'
            }`}
          >
            {pendingCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('registro')}
          className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
            activeTab === 'registro'
              ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Archive
              className={`h-4 w-4 ${
                activeTab === 'registro' ? 'text-emerald-700' : 'text-slate-400'
              }`}
            />
            <span>Registro</span>
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
              activeTab === 'registro'
                ? 'bg-emerald-700 text-white'
                : 'bg-slate-200 text-slate-700'
            }`}
          >
            {completedCount}
          </span>
        </button>
      </nav>

      <div className="border-t border-slate-100 bg-slate-50/70 p-4 text-xs text-slate-500">
        <div className="flex items-start gap-2 leading-relaxed">
          <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
          <p>
            Los PDFs se archivan en <strong>Pendientes</strong> y al completarse
            pasan a <strong>Registro / Completados</strong>. Se borran solos a los{' '}
            <strong>3 meses</strong>.
          </p>
        </div>
      </div>
    </aside>
  );
}
