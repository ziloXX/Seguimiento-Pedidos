export interface PickupEntry {
  id: string;
  delta: number;
  totalAfter: number;
  timestamp: string;
}

export interface SupplyItem {
  id: string;
  detalle: string;
  cantidadPedida: number;
  cantidadRetirada: number;
  completadoManual?: boolean;
  updatedAt?: string;
  historial?: PickupEntry[];
}

export type OrderStatus = 'pendiente' | 'completado';
export type PdfLocation = 'pendiente' | 'completado' | 'legacy';

export interface Order {
  id: string;
  numeroOrden: string;
  fecha: string;
  fechaIso: string;
  razonSocial: string;
  descripcion: string;
  insumos: SupplyItem[];
  status: OrderStatus;
  createdAt: string;
  completedAt: string | null;
  expiresAt: string | null;
  sourceFileName?: string;
  storedPdfFile?: string;
  pdfLocation?: PdfLocation;
  pdfMovePending?: boolean;
}

export interface ParsedOrderPdf {
  numeroOrden: string;
  fecha: string;
  fechaIso: string;
  razonSocial: string;
  descripcion: string;
  insumos: Array<{
    detalle: string;
    cantidadPedida: number;
  }>;
}

export interface ImportResult {
  imported: Order[];
  duplicates: string[];
  warnings: string[];
  errors: Array<{ fileName: string; message: string }>;
  orders: Order[];
}

export interface UpdateSupplyPayload {
  orderId: string;
  itemId: string;
  cantidadRetirada?: number;
  addDelta?: number;
  completadoManual?: boolean;
}

export interface UpdateSupplyResult {
  order: Order;
  orders: Order[];
  transitionedToCompleted: boolean;
  previousItemState: SupplyItem;
  pdfWarning?: string;
}

export interface UpdateOrderResult {
  order: Order;
  orders: Order[];
  transitionedToCompleted: boolean;
  pdfWarning?: string;
}

export interface ManualOrderSupplyInput {
  id?: string;
  detalle: string;
  cantidadPedida: number;
}

export interface ManualOrderInput {
  numeroOrden: string;
  fecha: string;
  razonSocial: string;
  descripcion: string;
  insumos: ManualOrderSupplyInput[];
}

export type UpdateOrderInput = ManualOrderInput;

export interface PdfBufferPayload {
  name: string;
  bytes: Uint8Array;
}

export interface AutoStartStatus {
  openAtLogin: boolean;
  supported: boolean;
}

export interface ElectronApi {
  listOrders: () => Promise<Order[]>;
  importDialog: () => Promise<ImportResult>;
  openArchiveFolder: () => Promise<{ ok: boolean; error?: string }>;
  importFiles: (filePaths: string[]) => Promise<ImportResult>;
  importBuffers: (files: PdfBufferPayload[]) => Promise<ImportResult>;
  createManualOrder: (input: ManualOrderInput) => Promise<Order[]>;
  updateOrder: (orderId: string, input: UpdateOrderInput) => Promise<UpdateOrderResult>;
  updateSupply: (payload: UpdateSupplyPayload) => Promise<UpdateSupplyResult>;
  undoCompletion: (orderId: string, itemId: string, previousItemState: SupplyItem) => Promise<Order[]>;
  reopenOrder: (orderId: string) => Promise<Order[]>;
  deleteOrder: (orderId: string) => Promise<Order[]>;
  openPdf: (orderId: string) => Promise<{ ok: boolean; error?: string }>;
  getAutoStart: () => Promise<AutoStartStatus>;
  setAutoStart: (enabled: boolean) => Promise<AutoStartStatus>;
  getPathForFile: (file: File) => string;
  onOrdersChanged: (callback: (orders: Order[]) => void) => () => void;
}

export function roundQty(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function formatQty(n: number): string {
  const rounded = roundQty(n);
  if (Math.abs(rounded - Math.round(rounded)) < 1e-6) {
    return String(Math.round(rounded));
  }
  return rounded.toFixed(2).replace(/\.?0+$/, '');
}

export function isSupplyComplete(item: SupplyItem): boolean {
  if (item.cantidadPedida > 0) {
    return item.cantidadRetirada + 1e-6 >= item.cantidadPedida;
  }
  return Boolean(item.completadoManual);
}

export function isOrderComplete(order: Order): boolean {
  return order.insumos.length > 0 && order.insumos.every(isSupplyComplete);
}

export function hasOrderPartialProgress(order: Order): boolean {
  return order.insumos.some(
    (item) =>
      item.cantidadRetirada > 0 ||
      (item.cantidadPedida === 0 && Boolean(item.completadoManual))
  );
}

export function getRemainingQty(item: SupplyItem): number {
  if (item.cantidadPedida <= 0) return 0;
  return Math.max(0, roundQty(item.cantidadPedida - item.cantidadRetirada));
}

export function addCalendarMonths(isoString: string, months: number): string {
  const base = new Date(isoString);
  if (Number.isNaN(base.getTime())) {
    throw new Error(`Fecha ISO inválida: ${isoString}`);
  }
  const origYear = base.getUTCFullYear();
  const origMonth = base.getUTCMonth();
  const origDay = base.getUTCDate();
  const hours = base.getUTCHours();
  const minutes = base.getUTCMinutes();
  const seconds = base.getUTCSeconds();
  const ms = base.getUTCMilliseconds();

  const totalMonths = origMonth + months;
  const targetYear = origYear + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;

  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(origDay, daysInTargetMonth);

  return new Date(Date.UTC(targetYear, targetMonth, clampedDay, hours, minutes, seconds, ms)).toISOString();
}

export function daysUntilExpiry(expiresAt: string | null, now: Date = new Date()): number {
  if (!expiresAt) return 0;
  const expMs = Date.parse(expiresAt);
  if (Number.isNaN(expMs)) return 0;
  return Math.max(0, Math.ceil((expMs - now.getTime()) / 86_400_000));
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function normalizeDateToDisplayAndIso(raw: string): { fecha: string; fechaIso: string } {
  const trimmed = raw.trim();
  const dmy = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return { fecha: trimmed, fechaIso: '' };
    }
    const dd = String(day).padStart(2, '0');
    const mm = String(month).padStart(2, '0');
    return {
      fecha: `${dd}/${mm}/${year}`,
      fechaIso: `${year}-${mm}-${dd}`
    };
  }

  const ymd = trimmed.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return { fecha: trimmed, fechaIso: '' };
    }
    const dd = String(day).padStart(2, '0');
    const mm = String(month).padStart(2, '0');
    return {
      fecha: `${dd}/${mm}/${year}`,
      fechaIso: `${year}-${mm}-${dd}`
    };
  }

  return {
    fecha: trimmed,
    fechaIso: ''
  };
}

/**
 * Devuelve un mensaje de error legible para la UI, quitando el prefijo que agrega
 * Electron al propagar errores por IPC ("Error invoking remote method '...': Error: ").
 */
export function extractErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  return (
    raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim() ||
    'Ocurrió un error inesperado.'
  );
}
