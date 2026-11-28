import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import path from 'node:path';
import {
  addCalendarMonths,
  isOrderComplete,
  normalizeDateToDisplayAndIso,
  roundQty,
  type ManualOrderInput,
  type Order,
  type OrderStatus,
  type ParsedOrderPdf,
  type PdfLocation,
  type SupplyItem,
  type UpdateOrderInput,
  type UpdateOrderResult,
  type UpdateSupplyPayload,
  type UpdateSupplyResult
} from '../shared/types.ts';

interface StoredDatabase {
  version: 1;
  orders: Order[];
}

export interface ImportOrderOutcome {
  duplicate: boolean;
  existingOrder?: Order;
  order?: Order;
  orders: Order[];
  warning?: string;
}

export interface ImportOrderOptions {
  sourceFilePath?: string;
  moveSourceFile?: boolean;
}

export interface OrderStoreDeps {
  renameFile?: (src: string, dest: string) => void;
  copyFile?: (src: string, dest: string) => void;
  unlinkFile?: (target: string) => void;
  readTextFile?: (target: string) => string;
}

interface MoveResult {
  moved: boolean;
  locked: boolean;
  error?: string;
}

interface BestEffortPdfMove {
  storedPdfFile?: string;
  pdfLocation?: PdfLocation;
  pdfMovePending: boolean;
  pdfWarning?: string;
  /** Ruta original del PDF si efectivamente se movió (para poder revertirlo). */
  movedFrom?: string;
  /** Ruta final del PDF si efectivamente se movió. */
  movedTo?: string;
}

const WINDOWS_RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

class InvalidDatabaseError extends Error {
  constructor() {
    super('Estructura de base de datos inválida.');
    this.name = 'InvalidDatabaseError';
  }
}

export class OrderStore {
  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly bakPath: string;
  private readonly tmpPath: string;
  private readonly archiveRootDir: string;
  private readonly pendingDir: string;
  private readonly completedDir: string;
  private readonly legacyPdfsDir: string;
  private readonly renameFile: (src: string, dest: string) => void;
  private readonly copyFile: (src: string, dest: string) => void;
  private readonly unlinkFile: (target: string) => void;
  private readonly readTextFile: (target: string) => string;

  constructor(dataDir: string, deps?: OrderStoreDeps) {
    this.dataDir = dataDir;
    this.dbPath = path.join(dataDir, 'orders.json');
    this.bakPath = path.join(dataDir, 'orders.bak.json');
    this.tmpPath = path.join(dataDir, 'orders.json.tmp');
    this.archiveRootDir = path.join(dataDir, 'Ordenes');
    this.pendingDir = path.join(this.archiveRootDir, 'Pendientes');
    this.completedDir = path.join(this.archiveRootDir, 'Completados');
    this.legacyPdfsDir = path.join(dataDir, 'pdfs');
    this.renameFile = deps?.renameFile ?? renameSync;
    this.copyFile = deps?.copyFile ?? copyFileSync;
    this.unlinkFile = deps?.unlinkFile ?? unlinkSync;
    this.readTextFile = deps?.readTextFile ?? ((target) => readFileSync(target, 'utf-8'));
  }

  private ensureDirs(): void {
    mkdirSync(this.dataDir, { recursive: true });
    mkdirSync(this.pendingDir, { recursive: true });
    mkdirSync(this.completedDir, { recursive: true });
  }

  getArchiveRootDir(): string {
    this.ensureDirs();
    return this.archiveRootDir;
  }

  private getLocationDir(location: PdfLocation): string {
    if (location === 'completado') return this.completedDir;
    if (location === 'legacy') return this.legacyPdfsDir;
    return this.pendingDir;
  }

  private locationFromStatus(status: OrderStatus): PdfLocation {
    return status === 'completado' ? 'completado' : 'pendiente';
  }

  private cleanFilePart(value: string): string {
    return value
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/[. ]+$/g, '')
      .trim();
  }

  private sanitizePdfFileName(
    rawName: string | undefined,
    numeroOrden: string | undefined,
    fallbackId: string
  ): string {
    const base = path.basename(rawName ?? '').trim();
    const ext = path.extname(base).toLowerCase() === '.pdf' ? '.pdf' : '';
    const rawStem = ext ? base.slice(0, -ext.length) : base;
    let safeStem = this.cleanFilePart(rawStem);
    if (!safeStem || safeStem === '.' || safeStem === '..') {
      safeStem = fallbackId.slice(0, 8);
    }
    if (WINDOWS_RESERVED_NAME_RE.test(safeStem)) {
      safeStem = `_${safeStem}`;
    }

    const cleanPrefix = this.cleanFilePart(numeroOrden ?? '') || fallbackId.slice(0, 8);
    const hasPrefix = safeStem
      .toLowerCase()
      .startsWith(`${cleanPrefix.toLowerCase()}__`);

    let fullStem = hasPrefix ? safeStem : `${cleanPrefix}__${safeStem}`;
    fullStem = this.cleanFilePart(fullStem) || fallbackId.slice(0, 8);
    if (fullStem.length > 100) {
      fullStem = this.cleanFilePart(fullStem.slice(0, 100)) || fallbackId.slice(0, 8);
    }
    if (WINDOWS_RESERVED_NAME_RE.test(fullStem)) {
      fullStem = `_${fullStem}`;
    }
    return `${fullStem}.pdf`;
  }

  private uniqueFileNameAcrossArchive(desiredName: string, existingOrders: Order[]): string {
    const ext = path.extname(desiredName) || '.pdf';
    const stem = path.basename(desiredName, ext);
    const knownNames = new Set(
      existingOrders
        .map((o) => o.storedPdfFile?.toLowerCase())
        .filter((n): n is string => Boolean(n))
    );

    const isTaken = (name: string): boolean => {
      if (knownNames.has(name.toLowerCase())) return true;
      return (
        existsSync(path.join(this.pendingDir, name)) ||
        existsSync(path.join(this.completedDir, name)) ||
        existsSync(path.join(this.legacyPdfsDir, name))
      );
    };

    let candidate = `${stem}${ext}`;
    let counter = 2;
    while (isTaken(candidate)) {
      candidate = `${stem} (${counter})${ext}`;
      counter += 1;
    }
    return candidate;
  }

  private tryMoveFileSafe(src: string, dest: string): MoveResult {
    if (path.resolve(src) === path.resolve(dest)) {
      return { moved: true, locked: false };
    }
    try {
      this.renameFile(src, dest);
      return { moved: true, locked: false };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const errMsg = err instanceof Error ? err.message : String(err);

      if (code === 'EXDEV') {
        try {
          this.copyFile(src, dest);
          try {
            this.unlinkFile(src);
            return { moved: true, locked: false };
          } catch (unlinkErr) {
            try {
              this.unlinkFile(dest);
            } catch {
              // Ignorar si no se pudo limpiar la copia
            }
            const unlinkMsg =
              unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr);
            return { moved: false, locked: true, error: unlinkMsg };
          }
        } catch (copyErr) {
          return {
            moved: false,
            locked: true,
            error: copyErr instanceof Error ? copyErr.message : String(copyErr)
          };
        }
      }

      const locked = code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
      return { moved: false, locked, error: errMsg };
    }
  }

  /**
   * Ubica el PDF de un pedido. Primero busca en `pdfLocation` (o, en registros viejos sin
   * `pdfLocation`, en la carpeta de su estado o legacy). Si no está ahí (por ejemplo porque
   * se movió a mano desde "Abrir carpeta" o por una caída tras mover el archivo), busca en
   * las demás carpetas del archivo SOLO si ningún otro pedido usa el mismo nombre de
   * archivo; así nunca se confunde el PDF de otro pedido con el propio.
   */
  private resolveOrderPdfLocationAndPath(
    order: Order,
    allOrders: Order[]
  ): { location: PdfLocation; filePath: string } | null {
    if (!order.storedPdfFile) return null;
    const fileName = order.storedPdfFile;

    const primaryLocations: PdfLocation[] = order.pdfLocation
      ? [order.pdfLocation]
      : [this.locationFromStatus(order.status), 'legacy'];

    for (const loc of primaryLocations) {
      const candidate = path.join(this.getLocationDir(loc), fileName);
      if (existsSync(candidate)) {
        return { location: loc, filePath: candidate };
      }
    }

    const lowerName = fileName.toLowerCase();
    const nameSharedWithOtherOrder = allOrders.some(
      (other) =>
        other.id !== order.id && other.storedPdfFile?.toLowerCase() === lowerName
    );
    if (nameSharedWithOtherOrder) return null;

    const allLocations: PdfLocation[] = ['pendiente', 'completado', 'legacy'];
    for (const loc of allLocations) {
      if (primaryLocations.includes(loc)) continue;
      const candidate = path.join(this.getLocationDir(loc), fileName);
      if (existsSync(candidate)) {
        return { location: loc, filePath: candidate };
      }
    }
    return null;
  }

  /** Intenta devolver a su carpeta original los PDFs movidos antes de un save() fallido. */
  private revertPdfMoves(moves: Array<BestEffortPdfMove | undefined>): void {
    for (const move of moves) {
      if (!move?.movedFrom || !move.movedTo) continue;
      if (!existsSync(move.movedTo) || existsSync(move.movedFrom)) continue;
      // Best effort: si no se puede revertir, el próximo load() reconcilia la ubicación
      this.tryMoveFileSafe(move.movedTo, move.movedFrom);
    }
  }

  /** Guarda y, si falla, revierte los movimientos de PDF realizados antes de relanzar. */
  private saveOrRevertPdfMoves(
    orders: Order[],
    moves: Array<BestEffortPdfMove | undefined>
  ): void {
    try {
      this.save(orders);
    } catch (saveErr) {
      this.revertPdfMoves(moves);
      throw saveErr;
    }
  }

  private moveOrderPdfBestEffort(
    order: Order,
    targetStatus: OrderStatus,
    allOrders: Order[]
  ): BestEffortPdfMove {
    if (!order.storedPdfFile) {
      return {
        storedPdfFile: undefined,
        pdfLocation: order.pdfLocation,
        pdfMovePending: false
      };
    }

    const resolved = this.resolveOrderPdfLocationAndPath(order, allOrders);
    const targetLocation = this.locationFromStatus(targetStatus);
    if (!resolved) {
      return {
        storedPdfFile: order.storedPdfFile,
        pdfLocation: order.pdfLocation ?? targetLocation,
        pdfMovePending: false
      };
    }

    if (resolved.location === targetLocation) {
      return {
        storedPdfFile: order.storedPdfFile,
        pdfLocation: targetLocation,
        pdfMovePending: false
      };
    }

    this.ensureDirs();
    const targetDir = this.getLocationDir(targetLocation);
    const others = allOrders.filter((o) => o.id !== order.id);
    const finalName = existsSync(path.join(targetDir, order.storedPdfFile))
      ? this.uniqueFileNameAcrossArchive(order.storedPdfFile, others)
      : order.storedPdfFile;
    const destPath = path.join(targetDir, finalName);

    const moveResult = this.tryMoveFileSafe(resolved.filePath, destPath);
    if (moveResult.moved) {
      return {
        storedPdfFile: finalName,
        pdfLocation: targetLocation,
        pdfMovePending: false,
        movedFrom: resolved.filePath,
        movedTo: destPath
      };
    }

    return {
      storedPdfFile: order.storedPdfFile,
      pdfLocation: resolved.location,
      pdfMovePending: true,
      pdfWarning:
        'El PDF está abierto en otro programa; el estado se guardó y el archivo se moverá automáticamente cuando lo cierres.'
    };
  }

  private removeOrderPdf(order: Order, remainingOrders: Order[]): void {
    const universe = [order, ...remainingOrders.filter((o) => o.id !== order.id)];
    const resolved = this.resolveOrderPdfLocationAndPath(order, universe);
    if (!resolved) return;

    const resolvedAbs = path.resolve(resolved.filePath);
    const sharedByAnotherOrder = remainingOrders.some((other) => {
      if (other.id === order.id) return false;
      const otherResolved = this.resolveOrderPdfLocationAndPath(other, universe);
      return otherResolved && path.resolve(otherResolved.filePath) === resolvedAbs;
    });

    if (sharedByAnotherOrder) return;

    try {
      unlinkSync(resolved.filePath);
    } catch {
      // Ignorar si el archivo está bloqueado externamente
    }
  }

  private parseStoredJson(filePath: string): Order[] | null {
    if (!existsSync(filePath)) return null;
    const raw = this.readTextFile(filePath);
    const parsed = JSON.parse(raw) as StoredDatabase | Order[];
    if (Array.isArray(parsed)) {
      return parsed;
    }
    if (parsed && Array.isArray(parsed.orders)) {
      return parsed.orders;
    }
    throw new InvalidDatabaseError();
  }

  /**
   * true solo si el error indica contenido dañado (JSON inválido o estructura inválida).
   * Los errores de E/S (EBUSY, EPERM, EACCES, ...) NO cuentan como corrupción.
   */
  private isCorruptionError(err: unknown): boolean {
    return err instanceof SyntaxError || err instanceof InvalidDatabaseError;
  }

  private isMissingFileError(err: unknown): boolean {
    return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
  }

  private readOrdersRaw(): Order[] {
    if (existsSync(this.dbPath)) {
      try {
        const parsed = this.parseStoredJson(this.dbPath);
        if (parsed) return parsed;
      } catch (err) {
        if (!this.isCorruptionError(err)) {
          if (!this.isMissingFileError(err)) {
            // Error transitorio de E/S (archivo bloqueado, sin permisos, etc.): no tocar un
            // orders.json posiblemente sano ni seguir con [] (eso lo pisaría al guardar).
            throw err;
          }
          // Desapareció entre existsSync y la lectura: seguir con el backup
        } else {
          // Cuarentenar archivo corrupto sin pisar orders.bak.json
          try {
            const corruptPath = path.join(
              this.dataDir,
              `orders.corrupt-${Date.now()}.json`
            );
            renameSync(this.dbPath, corruptPath);
          } catch {
            // Ignorar si no se pudo renombrar
          }
        }
      }
    }

    if (existsSync(this.bakPath)) {
      try {
        const parsedBak = this.parseStoredJson(this.bakPath);
        if (parsedBak) return parsedBak;
      } catch (err) {
        if (!this.isCorruptionError(err) && !this.isMissingFileError(err)) {
          // Backup temporalmente ilegible: no continuar con [] (el próximo save lo pisaría)
          throw err;
        }
        // Backup también inválido
      }
    }

    return [];
  }

  save(orders: Order[]): void {
    this.ensureDirs();
    if (existsSync(this.dbPath)) {
      try {
        if (this.parseStoredJson(this.dbPath) !== null) {
          copyFileSync(this.dbPath, this.bakPath);
        }
      } catch {
        // Nunca sobrescribir orders.bak.json con un orders.json corrupto
      }
    }
    const payload: StoredDatabase = {
      version: 1,
      orders
    };
    writeFileSync(this.tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
    let lastRenameErr: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        renameSync(this.tmpPath, this.dbPath);
        return;
      } catch (err) {
        lastRenameErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        const transient = code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
        if (!transient || attempt === 2) {
          throw err;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
    throw lastRenameErr;
  }

  getPdfAbsolutePath(orderId: string): string | null {
    const orders = this.load();
    const order = orders.find((o) => o.id === orderId);
    if (!order) return null;
    return this.resolveOrderPdfLocationAndPath(order, orders)?.filePath ?? null;
  }

  purgeExpired(now: Date = new Date()): {
    orders: Order[];
    purgedCount: number;
    reconciledCount: number;
  } {
    const current = this.readOrdersRaw();
    const nowMs = now.getTime();
    const kept: Order[] = [];
    const expiredOrders: Order[] = [];

    for (const order of current) {
      let isExpired = false;
      if (order.status === 'completado') {
        try {
          const expiryIso =
            order.expiresAt ??
            (order.completedAt ? addCalendarMonths(order.completedAt, 3) : null);
          if (expiryIso) {
            const expiryMs = Date.parse(expiryIso);
            if (!Number.isNaN(expiryMs) && expiryMs <= nowMs) {
              isExpired = true;
            }
          }
        } catch {
          // Si alguna fecha está mal formada, conservar el registro sin romper la app
          isExpired = false;
        }
      }

      if (isExpired) {
        expiredOrders.push(order);
      } else {
        kept.push(order);
      }
    }

    let reconciledCount = 0;
    const pdfMoves: BestEffortPdfMove[] = [];
    const finalOrders = kept.map((order) => {
      if (!order.pdfMovePending) {
        // Reconciliar pdfLocation si el PDF aparece (de forma inequívoca) en otra carpeta,
        // p. ej. porque se movió a mano o hubo una caída justo después de moverlo.
        if (!order.storedPdfFile) return order;
        // Se usa `current` (incluye vencidos) para que la unicidad del nombre sea estricta.
        const resolved = this.resolveOrderPdfLocationAndPath(order, current);
        if (resolved && resolved.location !== order.pdfLocation) {
          reconciledCount += 1;
          return { ...order, pdfLocation: resolved.location };
        }
        return order;
      }
      const moveOutcome = this.moveOrderPdfBestEffort(order, order.status, current);
      if (!moveOutcome.pdfMovePending) {
        pdfMoves.push(moveOutcome);
        reconciledCount += 1;
        return {
          ...order,
          storedPdfFile: moveOutcome.storedPdfFile,
          pdfLocation: moveOutcome.pdfLocation,
          pdfMovePending: false
        };
      }
      return order;
    });

    if (expiredOrders.length > 0 || reconciledCount > 0) {
      this.saveOrRevertPdfMoves(finalOrders, pdfMoves);
    }

    // Borrar los PDFs vencidos recién después de guardar: si save() falla, el registro
    // sigue en la base y su PDF no se pierde.
    for (const expired of expiredOrders) {
      this.removeOrderPdf(expired, finalOrders);
    }

    return {
      orders: finalOrders,
      purgedCount: expiredOrders.length,
      reconciledCount
    };
  }

  load(now: Date = new Date()): Order[] {
    const { orders } = this.purgeExpired(now);
    return orders;
  }

  importParsedOrder(
    parsed: ParsedOrderPdf,
    sourceFileName?: string,
    pdfBuffer?: Uint8Array | Buffer,
    now: Date = new Date(),
    options?: ImportOrderOptions
  ): ImportOrderOutcome {
    const orders = this.load(now);
    const normalizedNum = parsed.numeroOrden.trim().toUpperCase();

    if (normalizedNum) {
      const existing = orders.find(
        (o) => o.numeroOrden.trim().toUpperCase() === normalizedNum
      );
      if (existing) {
        return {
          duplicate: true,
          existingOrder: existing,
          orders
        };
      }
    }

    const orderId = randomUUID();
    let storedPdfFile: string | undefined;
    let pdfLocation: PdfLocation | undefined;
    let warning: string | undefined;
    let destPath: string | undefined;
    let movedFromSource = false;

    const hasSourceToMove = Boolean(
      options?.moveSourceFile &&
        options.sourceFilePath &&
        existsSync(options.sourceFilePath)
    );

    if (hasSourceToMove || (pdfBuffer && pdfBuffer.byteLength > 0)) {
      this.ensureDirs();
      const desiredName = this.sanitizePdfFileName(
        sourceFileName,
        parsed.numeroOrden,
        orderId
      );
      const finalName = this.uniqueFileNameAcrossArchive(desiredName, orders);
      destPath = path.join(this.pendingDir, finalName);

      if (hasSourceToMove && options?.sourceFilePath) {
        const moveRes = this.tryMoveFileSafe(options.sourceFilePath, destPath);
        if (moveRes.moved) {
          movedFromSource = true;
        } else if (pdfBuffer && pdfBuffer.byteLength > 0) {
          writeFileSync(destPath, pdfBuffer);
          warning = `El archivo "${sourceFileName ?? finalName}" está abierto en otro programa; se guardó una copia en Pendientes y el original quedó en su carpeta.`;
        } else {
          throw new Error(
            moveRes.error || 'No se pudo mover el archivo PDF seleccionado.'
          );
        }
      } else if (pdfBuffer && pdfBuffer.byteLength > 0) {
        writeFileSync(destPath, pdfBuffer);
      }

      storedPdfFile = finalName;
      pdfLocation = 'pendiente';
    }

    const createdAt = now.toISOString();
    const newOrder: Order = {
      id: orderId,
      numeroOrden: parsed.numeroOrden.trim(),
      fecha: parsed.fecha,
      fechaIso: parsed.fechaIso,
      razonSocial: parsed.razonSocial.trim(),
      descripcion: parsed.descripcion.trim(),
      insumos: parsed.insumos.map((item) => ({
        id: randomUUID(),
        detalle: item.detalle.trim(),
        cantidadPedida: roundQty(item.cantidadPedida),
        cantidadRetirada: 0,
        completadoManual: false,
        historial: []
      })),
      status: 'pendiente',
      createdAt,
      completedAt: null,
      expiresAt: null,
      sourceFileName,
      storedPdfFile,
      pdfLocation,
      pdfMovePending: false
    };

    const nextOrders = [newOrder, ...orders];
    try {
      this.save(nextOrders);
    } catch (saveErr) {
      // Revertir movimiento/copia si falla el guardado en JSON
      if (destPath && existsSync(destPath)) {
        if (movedFromSource && options?.sourceFilePath) {
          // El archivo en Pendientes es la ÚNICA copia del PDF original: intentar
          // devolverlo a su carpeta y, si no se puede, dejarlo intacto (nunca borrarlo).
          if (!existsSync(options.sourceFilePath)) {
            this.tryMoveFileSafe(destPath, options.sourceFilePath);
          }
        } else {
          // Copia escrita desde pdfBuffer: el original sigue en su lugar, se puede borrar
          try {
            unlinkSync(destPath);
          } catch {
            // ignore
          }
        }
      }
      throw saveErr;
    }

    return {
      duplicate: false,
      order: newOrder,
      orders: nextOrders,
      warning
    };
  }

  createManualOrder(input: ManualOrderInput, now: Date = new Date()): Order[] {
    const orders = this.load(now);
    const { fecha, fechaIso } = normalizeDateToDisplayAndIso(input.fecha);
    const createdAt = now.toISOString();

    const insumos: SupplyItem[] = input.insumos
      .filter((i) => i.detalle.trim().length > 0)
      .map((i) => ({
        id: randomUUID(),
        detalle: i.detalle.trim(),
        cantidadPedida: Math.max(0, roundQty(i.cantidadPedida)),
        cantidadRetirada: 0,
        completadoManual: false,
        historial: []
      }));

    if (insumos.length === 0) {
      throw new Error('Debe agregar al menos un insumo al pedido.');
    }

    const newOrder: Order = {
      id: randomUUID(),
      numeroOrden: input.numeroOrden.trim(),
      fecha,
      fechaIso,
      razonSocial: input.razonSocial.trim(),
      descripcion: input.descripcion.trim(),
      insumos,
      status: 'pendiente',
      createdAt,
      completedAt: null,
      expiresAt: null
    };

    const nextOrders = [newOrder, ...orders];
    this.save(nextOrders);
    return nextOrders;
  }

  updateOrder(
    orderId: string,
    input: UpdateOrderInput,
    now: Date = new Date()
  ): UpdateOrderResult {
    const orders = this.load(now);
    const index = orders.findIndex((o) => o.id === orderId);
    if (index === -1) {
      throw new Error('No se encontró el pedido especificado.');
    }

    const existing = orders[index];
    const wasCompleteBefore = isOrderComplete(existing);
    const { fecha, fechaIso } = normalizeDateToDisplayAndIso(input.fecha);

    const existingMap = new Map(existing.insumos.map((item) => [item.id, item]));
    const updatedInsumos: SupplyItem[] = input.insumos
      .filter((i) => i.detalle.trim().length > 0)
      .map((i) => {
        const prev = i.id ? existingMap.get(i.id) : undefined;
        const cantidadPedida = Math.max(0, roundQty(i.cantidadPedida));
        const clampedRetirada = prev
          ? cantidadPedida > 0
            ? Math.min(cantidadPedida, Math.max(0, roundQty(prev.cantidadRetirada)))
            : Math.max(0, roundQty(prev.cantidadRetirada))
          : 0;
        return {
          id: prev?.id ?? randomUUID(),
          detalle: i.detalle.trim(),
          cantidadPedida,
          cantidadRetirada: clampedRetirada,
          completadoManual: prev ? prev.completadoManual : false,
          updatedAt: prev?.updatedAt,
          historial: prev?.historial ?? []
        };
      });

    if (updatedInsumos.length === 0) {
      throw new Error('El pedido debe tener al menos un insumo.');
    }

    const draftOrder: Order = {
      ...existing,
      numeroOrden: input.numeroOrden.trim(),
      fecha,
      fechaIso,
      razonSocial: input.razonSocial.trim(),
      descripcion: input.descripcion.trim(),
      insumos: updatedInsumos
    };

    let transitionedToCompleted = false;
    let pdfWarning: string | undefined;
    let pdfMove: BestEffortPdfMove | undefined;
    const completeNow = isOrderComplete(draftOrder);

    if (existing.status === 'pendiente' && !wasCompleteBefore && completeNow) {
      const completedAt = now.toISOString();
      const moveOutcome = this.moveOrderPdfBestEffort(existing, 'completado', orders);
      pdfMove = moveOutcome;
      draftOrder.storedPdfFile = moveOutcome.storedPdfFile;
      draftOrder.pdfLocation = moveOutcome.pdfLocation;
      draftOrder.pdfMovePending = moveOutcome.pdfMovePending;
      pdfWarning = moveOutcome.pdfWarning;
      draftOrder.status = 'completado';
      draftOrder.completedAt = completedAt;
      draftOrder.expiresAt = addCalendarMonths(completedAt, 3);
      transitionedToCompleted = true;
    } else if (existing.status === 'completado' && !completeNow) {
      const moveOutcome = this.moveOrderPdfBestEffort(existing, 'pendiente', orders);
      pdfMove = moveOutcome;
      draftOrder.storedPdfFile = moveOutcome.storedPdfFile;
      draftOrder.pdfLocation = moveOutcome.pdfLocation;
      draftOrder.pdfMovePending = moveOutcome.pdfMovePending;
      pdfWarning = moveOutcome.pdfWarning;
      draftOrder.status = 'pendiente';
      draftOrder.completedAt = null;
      draftOrder.expiresAt = null;
    }

    const nextOrders = [...orders];
    nextOrders[index] = draftOrder;
    this.saveOrRevertPdfMoves(nextOrders, [pdfMove]);
    return {
      order: draftOrder,
      orders: nextOrders,
      transitionedToCompleted,
      pdfWarning
    };
  }

  updateSupply(payload: UpdateSupplyPayload, now: Date = new Date()): UpdateSupplyResult {
    const orders = this.load(now);
    const orderIndex = orders.findIndex((o) => o.id === payload.orderId);
    if (orderIndex === -1) {
      throw new Error('No se encontró el pedido.');
    }

    const order = orders[orderIndex];
    const itemIndex = order.insumos.findIndex((i) => i.id === payload.itemId);
    if (itemIndex === -1) {
      throw new Error('No se encontró el insumo dentro del pedido.');
    }

    const prevItem = order.insumos[itemIndex];
    const previousItemState: SupplyItem = {
      ...prevItem,
      historial: prevItem.historial ? [...prevItem.historial] : []
    };

    let nextRetirada = prevItem.cantidadRetirada;
    if (typeof payload.addDelta === 'number' && Number.isFinite(payload.addDelta)) {
      nextRetirada = Math.max(0, roundQty(prevItem.cantidadRetirada + payload.addDelta));
    } else if (
      typeof payload.cantidadRetirada === 'number' &&
      Number.isFinite(payload.cantidadRetirada)
    ) {
      nextRetirada = Math.max(0, roundQty(payload.cantidadRetirada));
    }

    if (prevItem.cantidadPedida > 0) {
      nextRetirada = Math.min(prevItem.cantidadPedida, nextRetirada);
    }

    const nextCompletadoManual =
      typeof payload.completadoManual === 'boolean'
        ? payload.completadoManual
        : prevItem.completadoManual;

    const timestamp = now.toISOString();
    const delta = roundQty(nextRetirada - prevItem.cantidadRetirada);
    const nextHistorial = [...(prevItem.historial ?? [])];
    if (Math.abs(delta) > 1e-6) {
      nextHistorial.push({
        id: randomUUID(),
        delta,
        totalAfter: nextRetirada,
        timestamp
      });
    }

    const updatedItem: SupplyItem = {
      ...prevItem,
      cantidadRetirada: nextRetirada,
      completadoManual: nextCompletadoManual,
      updatedAt: timestamp,
      historial: nextHistorial.slice(-50)
    };

    const nextInsumos = [...order.insumos];
    nextInsumos[itemIndex] = updatedItem;

    let nextOrder: Order = {
      ...order,
      insumos: nextInsumos
    };

    let transitionedToCompleted = false;
    let pdfWarning: string | undefined;
    let pdfMove: BestEffortPdfMove | undefined;
    if (order.status === 'pendiente' && isOrderComplete(nextOrder)) {
      const completedAt = now.toISOString();
      const moveOutcome = this.moveOrderPdfBestEffort(order, 'completado', orders);
      pdfMove = moveOutcome;
      nextOrder = {
        ...nextOrder,
        storedPdfFile: moveOutcome.storedPdfFile,
        pdfLocation: moveOutcome.pdfLocation,
        pdfMovePending: moveOutcome.pdfMovePending,
        status: 'completado',
        completedAt,
        expiresAt: addCalendarMonths(completedAt, 3)
      };
      pdfWarning = moveOutcome.pdfWarning;
      transitionedToCompleted = true;
    }

    const nextOrders = [...orders];
    nextOrders[orderIndex] = nextOrder;
    this.saveOrRevertPdfMoves(nextOrders, [pdfMove]);

    return {
      order: nextOrder,
      orders: nextOrders,
      transitionedToCompleted,
      previousItemState,
      pdfWarning
    };
  }

  undoCompletion(
    orderId: string,
    itemId: string,
    previousItemState: SupplyItem,
    now: Date = new Date()
  ): Order[] {
    const orders = this.load(now);
    const orderIndex = orders.findIndex((o) => o.id === orderId);
    if (orderIndex === -1) return orders;

    const order = orders[orderIndex];
    if (order.status !== 'completado') {
      return orders;
    }

    const itemIndex = order.insumos.findIndex((i) => i.id === itemId);
    if (itemIndex === -1) return orders;

    const currentItem = order.insumos[itemIndex];
    const rawQty = Number(previousItemState?.cantidadRetirada);
    const safeQty = Number.isFinite(rawQty) ? Math.max(0, roundQty(rawQty)) : 0;
    const clampedQty =
      currentItem.cantidadPedida > 0
        ? Math.min(currentItem.cantidadPedida, safeQty)
        : safeQty;

    const restoredItem: SupplyItem = {
      ...currentItem,
      id: itemId,
      cantidadRetirada: clampedQty,
      completadoManual: Boolean(previousItemState?.completadoManual),
      updatedAt: now.toISOString(),
      historial: Array.isArray(previousItemState?.historial)
        ? previousItemState.historial.slice(-50)
        : currentItem.historial
    };

    const nextInsumos = [...order.insumos];
    nextInsumos[itemIndex] = restoredItem;

    const moveOutcome = this.moveOrderPdfBestEffort(order, 'pendiente', orders);

    const nextOrder: Order = {
      ...order,
      insumos: nextInsumos,
      storedPdfFile: moveOutcome.storedPdfFile,
      pdfLocation: moveOutcome.pdfLocation,
      pdfMovePending: moveOutcome.pdfMovePending,
      status: 'pendiente',
      completedAt: null,
      expiresAt: null
    };

    const nextOrders = [...orders];
    nextOrders[orderIndex] = nextOrder;
    this.saveOrRevertPdfMoves(nextOrders, [moveOutcome]);
    return nextOrders;
  }

  reopenOrder(orderId: string, now: Date = new Date()): Order[] {
    const orders = this.load(now);
    const orderIndex = orders.findIndex((o) => o.id === orderId);
    if (orderIndex === -1) {
      throw new Error('No se encontró el pedido.');
    }

    const order = orders[orderIndex];
    const moveOutcome = this.moveOrderPdfBestEffort(order, 'pendiente', orders);

    const nextOrder: Order = {
      ...order,
      storedPdfFile: moveOutcome.storedPdfFile,
      pdfLocation: moveOutcome.pdfLocation,
      pdfMovePending: moveOutcome.pdfMovePending,
      status: 'pendiente',
      completedAt: null,
      expiresAt: null
    };

    const nextOrders = [...orders];
    nextOrders[orderIndex] = nextOrder;
    this.saveOrRevertPdfMoves(nextOrders, [moveOutcome]);
    return nextOrders;
  }

  deleteOrder(orderId: string, now: Date = new Date()): Order[] {
    const orders = this.load(now);
    const target = orders.find((o) => o.id === orderId);
    const nextOrders = orders.filter((o) => o.id !== orderId);
    // Guardar primero: si save() falla, el pedido sigue en la base y no se borra su PDF.
    this.save(nextOrders);
    if (target) {
      this.removeOrderPdf(target, nextOrders);
    }
    return nextOrders;
  }
}
