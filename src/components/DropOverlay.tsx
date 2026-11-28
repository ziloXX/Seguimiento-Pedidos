import { FileUp } from 'lucide-react';

interface DropOverlayProps {
  visible: boolean;
}

export function DropOverlay({ visible }: DropOverlayProps) {
  if (!visible) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-blue-900/35 p-6 backdrop-blur-xs">
      <div className="flex flex-col items-center rounded-3xl border-2 border-dashed border-blue-400 bg-white/95 px-12 py-10 text-center shadow-2xl">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-100 text-blue-700">
          <FileUp className="h-7 w-7" />
        </div>
        <h3 className="text-lg font-bold text-slate-900">
          Soltá las órdenes PDF aquí
        </h3>
        <p className="mt-1 text-sm text-slate-600">
          Se leerán automáticamente la fecha, razón social, descripción e insumos.
        </p>
      </div>
    </div>
  );
}
