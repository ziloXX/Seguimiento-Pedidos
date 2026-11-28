import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  tone: 'success' | 'info' | 'warning' | 'error';
  title: string;
  description?: string;
  actionLabel?: string;
  pinned?: boolean;
  onAction?: () => void | Promise<void>;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed right-5 bottom-5 z-50 flex w-96 max-w-[calc(100vw-2.5rem)] flex-col gap-2">
      {toasts.map((toast) => {
        const colors =
          toast.tone === 'success'
            ? 'border-emerald-200 bg-white text-slate-900'
            : toast.tone === 'warning'
              ? 'border-amber-200 bg-white text-slate-900'
              : toast.tone === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-950'
                : 'border-slate-200 bg-white text-slate-900';

        const icon =
          toast.tone === 'success' ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          ) : toast.tone === 'error' || toast.tone === 'warning' ? (
            <AlertCircle
              className={`h-5 w-5 shrink-0 ${
                toast.tone === 'error' ? 'text-rose-600' : 'text-amber-600'
              }`}
            />
          ) : (
            <Info className="h-5 w-5 shrink-0 text-blue-600" />
          );

        return (
          <div
            key={toast.id}
            className={`flex items-start gap-3 rounded-2xl border p-3.5 shadow-lg ${colors}`}
          >
            <div className="mt-0.5">{icon}</div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 text-xs text-slate-600">
                  {toast.description}
                </p>
              )}
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    const action = toast.onAction;
                    onDismiss(toast.id);
                    Promise.resolve(action?.()).catch(() => {
                      // Error manejado por el llamador
                    });
                  }}
                  className="mt-2 rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-slate-700"
                >
                  {toast.actionLabel}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
