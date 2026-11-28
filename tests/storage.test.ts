import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderStore } from '../electron/storage.ts';
import {
  addCalendarMonths,
  isOrderComplete,
  isSupplyComplete,
  normalizeDateToDisplayAndIso,
  type Order,
  type ParsedOrderPdf
} from '../shared/types.ts';

function sampleParsed(overrides: Partial<ParsedOrderPdf> = {}): ParsedOrderPdf {
  return {
    numeroOrden: '2026-000101',
    fecha: '06/11/2026',
    fechaIso: '2026-11-06',
    razonSocial: 'PROVEEDOR EJEMPLO S.A.',
    descripcion: 'nota de pedido ejemplo',
    insumos: [
      { detalle: 'Insumo A', cantidadPedida: 2 },
      { detalle: 'Insumo B', cantidadPedida: 3 }
    ],
    ...overrides
  };
}

describe('OrderStore y flujo de archivado / expiración de PDFs', () => {
  let tempDir: string;
  let downloadsDir: string;
  let appDataDir: string;
  let store: OrderStore;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'seguidor-pedidos-test-'));
    downloadsDir = path.join(tempDir, 'DescargasSimuladas');
    appDataDir = path.join(tempDir, 'appData');
    mkdirSync(downloadsDir, { recursive: true });
    store = new OrderStore(appDataDir);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('mueve el PDF desde Descargas a Ordenes/Pendientes con prefijo único y no mueve si es duplicado', () => {
    const sourcePdf = path.join(downloadsDir, 'orden-ejemplo-101.pdf');
    const duplicatePdf = path.join(downloadsDir, 'orden-ejemplo-copia.pdf');
    const pdfBytes = Buffer.from('%PDF-1.4 fake');
    writeFileSync(sourcePdf, pdfBytes);
    writeFileSync(duplicatePdf, pdfBytes);

    const first = store.importParsedOrder(
      sampleParsed(),
      'orden-ejemplo-101.pdf',
      pdfBytes,
      new Date('2026-11-06T10:00:00.000Z'),
      { sourceFilePath: sourcePdf, moveSourceFile: true }
    );
    expect(first.duplicate).toBe(false);
    expect(first.order).toBeDefined();
    expect(first.orders).toHaveLength(1);
    expect(first.order?.status).toBe('pendiente');
    expect(first.order?.pdfLocation).toBe('pendiente');

    expect(existsSync(sourcePdf)).toBe(false);
    const archivedPendingPath = store.getPdfAbsolutePath(first.order!.id)!;
    expect(archivedPendingPath).toBe(
      path.join(
        store.getArchiveRootDir(),
        'Pendientes',
        '2026-000101__orden-ejemplo-101.pdf'
      )
    );
    expect(existsSync(archivedPendingPath)).toBe(true);

    const second = store.importParsedOrder(
      sampleParsed(),
      'orden-ejemplo-copia.pdf',
      pdfBytes,
      new Date('2026-11-06T10:05:00.000Z'),
      { sourceFilePath: duplicatePdf, moveSourceFile: true }
    );
    expect(second.duplicate).toBe(true);
    expect(second.orders).toHaveLength(1);
    expect(existsSync(duplicatePdf)).toBe(true);
  });

  it('registra retiros parciales con tope en la cantidad pedida, mueve el PDF a Completados y lo devuelve con Deshacer', () => {
    const t0 = new Date('2026-11-06T10:00:00.000Z');
    const { order } = store.importParsedOrder(
      sampleParsed(),
      'ejemplo.pdf',
      Buffer.from('%PDF-1.4 sample'),
      t0
    );
    const ord = order!;
    const item0 = ord.insumos[0];
    const item1 = ord.insumos[1];
    const pendingPdfPath = path.join(
      store.getArchiveRootDir(),
      'Pendientes',
      '2026-000101__ejemplo.pdf'
    );
    const completedPdfPath = path.join(
      store.getArchiveRootDir(),
      'Completados',
      '2026-000101__ejemplo.pdf'
    );

    expect(existsSync(pendingPdfPath)).toBe(true);

    // Retiro parcial de item0 (1 de 2)
    const r1 = store.updateSupply(
      { orderId: ord.id, itemId: item0.id, addDelta: 1 },
      new Date('2026-11-06T11:00:00.000Z')
    );
    expect(r1.transitionedToCompleted).toBe(false);
    expect(r1.order.status).toBe('pendiente');
    expect(isSupplyComplete(r1.order.insumos[0])).toBe(false);
    expect(r1.order.insumos[0].cantidadRetirada).toBe(1);

    // Intentar pasar más del total pedido (1 + 5 -> se acota a 2)
    const r2 = store.updateSupply(
      { orderId: ord.id, itemId: item0.id, addDelta: 5 },
      new Date('2026-11-06T12:00:00.000Z')
    );
    expect(r2.order.insumos[0].cantidadRetirada).toBe(2);
    expect(isSupplyComplete(r2.order.insumos[0])).toBe(true);

    // undoCompletion ignorado mientras el pedido siga en 'pendiente'
    const noopUndo = store.undoCompletion(ord.id, item0.id, r2.previousItemState);
    expect(noopUndo[0].insumos[0].cantidadRetirada).toBe(2);

    // Retiro parcial de item1 (1.5 de 3)
    const r3 = store.updateSupply(
      { orderId: ord.id, itemId: item1.id, cantidadRetirada: 1.5 },
      new Date('2026-11-06T13:00:00.000Z')
    );
    expect(r3.order.insumos[1].cantidadRetirada).toBe(1.5);

    // Completamos item1 (+1.5 => 3 de 3) -> pasa a Completados y mueve el PDF
    const completedAt = new Date('2026-11-06T14:00:00.000Z');
    const r4 = store.updateSupply(
      { orderId: ord.id, itemId: item1.id, addDelta: 1.5 },
      completedAt
    );
    expect(r4.transitionedToCompleted).toBe(true);
    expect(r4.order.status).toBe('completado');
    expect(r4.order.pdfLocation).toBe('completado');
    expect(isOrderComplete(r4.order)).toBe(true);
    expect(r4.order.completedAt).toBe(completedAt.toISOString());
    expect(r4.order.expiresAt).toBe('2027-02-06T14:00:00.000Z');
    expect(existsSync(pendingPdfPath)).toBe(false);
    expect(existsSync(completedPdfPath)).toBe(true);
    expect(store.getPdfAbsolutePath(ord.id)).toBe(completedPdfPath);

    // Deshacer -> devuelve PDF a Pendientes
    const undone = store.undoCompletion(ord.id, item1.id, r4.previousItemState);
    expect(undone[0].status).toBe('pendiente');
    expect(undone[0].pdfLocation).toBe('pendiente');
    expect(undone[0].completedAt).toBeNull();
    expect(undone[0].expiresAt).toBeNull();
    expect(undone[0].insumos[1].cantidadRetirada).toBe(1.5);
    expect(existsSync(pendingPdfPath)).toBe(true);
    expect(existsSync(completedPdfPath)).toBe(false);
  });

  it('al editar un pedido reabierto ya completo no lo vuelve solo a Registro', () => {
    const parsed = sampleParsed({
      numeroOrden: '2026-000102',
      insumos: [
        { detalle: 'INSUMO DEMO A', cantidadPedida: 1 },
        { detalle: 'SERVICIO TECNICO SIN CANTIDAD', cantidadPedida: 0 }
      ]
    });
    const { order } = store.importParsedOrder(
      parsed,
      'servicio.pdf',
      Buffer.from('%PDF-1.4 servicio')
    );
    const ord = order!;

    store.updateSupply({
      orderId: ord.id,
      itemId: ord.insumos[0].id,
      cantidadRetirada: 1
    });
    const r2 = store.updateSupply({
      orderId: ord.id,
      itemId: ord.insumos[1].id,
      completadoManual: true
    });
    expect(r2.transitionedToCompleted).toBe(true);

    // Reabrir pedido lo devuelve a pendientes
    const reopened = store.reopenOrder(ord.id);
    expect(reopened[0].status).toBe('pendiente');
    expect(reopened[0].pdfLocation).toBe('pendiente');

    // Editar solo la descripción de un pedido reabierto no lo manda de vuelta a Registro
    const editRes = store.updateOrder(ord.id, {
      numeroOrden: '2026-000102',
      fecha: '06/11/2026',
      razonSocial: 'TALLER DEMO S.R.L.',
      descripcion: 'DESCRIPCION CORREGIDA',
      insumos: reopened[0].insumos.map((i) => ({
        id: i.id,
        detalle: i.detalle,
        cantidadPedida: i.cantidadPedida
      }))
    });
    expect(editRes.transitionedToCompleted).toBe(false);
    expect(editRes.order.status).toBe('pendiente');
    expect(editRes.order.descripcion).toBe('DESCRIPCION CORREGIDA');
  });

  it('no borra el PDF de otro pedido ante colisión de nombre entre Pendientes y Completados', () => {
    const archiveDir = store.getArchiveRootDir();
    const pendingDir = path.join(archiveDir, 'Pendientes');
    const completedDir = path.join(archiveDir, 'Completados');

    const a = store.importParsedOrder(
      sampleParsed({
        numeroOrden: '2026-000100',
        insumos: [{ detalle: 'item A', cantidadPedida: 1 }]
      }),
      'Reporte.pdf',
      Buffer.from('%PDF-A'),
      new Date('2026-11-01T10:00:00.000Z')
    ).order!;
    const b = store.importParsedOrder(
      sampleParsed({
        numeroOrden: '2026-000200',
        insumos: [{ detalle: 'item B', cantidadPedida: 1 }]
      }),
      'Reporte.pdf',
      Buffer.from('%PDF-B'),
      new Date('2026-11-01T10:05:00.000Z')
    ).order!;

    expect(a.storedPdfFile).not.toBe(b.storedPdfFile);

    writeFileSync(path.join(completedDir, 'Reporte.pdf'), Buffer.from('%PDF-LEGACY-A'));
    writeFileSync(path.join(pendingDir, 'Reporte.pdf'), Buffer.from('%PDF-LEGACY-B'));
    const legacyOrders: Order[] = [
      {
        ...a,
        status: 'completado',
        completedAt: '2026-08-01T10:00:00.000Z',
        expiresAt: '2026-11-01T10:00:00.000Z',
        storedPdfFile: 'Reporte.pdf',
        pdfLocation: 'completado'
      },
      {
        ...b,
        status: 'pendiente',
        storedPdfFile: 'Reporte.pdf',
        pdfLocation: 'pendiente'
      }
    ];
    store.save(legacyOrders);

    const afterPurge = store.load(new Date('2026-11-02T10:00:00.000Z'));
    expect(afterPurge).toHaveLength(1);
    expect(afterPurge[0].id).toBe(b.id);
    expect(existsSync(path.join(completedDir, 'Reporte.pdf'))).toBe(false);
    expect(existsSync(path.join(pendingDir, 'Reporte.pdf'))).toBe(true);
    expect(store.getPdfAbsolutePath(b.id)).toBe(path.join(pendingDir, 'Reporte.pdf'));
  });

  it('maneja PDF bloqueado (EBUSY/EXDEV) completando el pedido sin copias huérfanas y reconcilia al desbloquearse', () => {
    let locked = true;
    const lockableStore = new OrderStore(appDataDir, {
      renameFile: (src, dest) => {
        if (locked && src.includes('Ordenes')) {
          const err = new Error('EBUSY: resource busy or locked') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        }
        renameSync(src, dest);
      },
      unlinkFile: (target) => {
        if (locked && target.includes('Ordenes')) {
          const err = new Error('EBUSY: resource busy or locked') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        }
        unlinkSync(target);
      }
    });

    const ord = lockableStore.importParsedOrder(
      sampleParsed({ insumos: [{ detalle: 'item', cantidadPedida: 1 }] }),
      'bloqueado.pdf',
      Buffer.from('%PDF-LOCKED')
    ).order!;

    const pendingPdf = path.join(
      lockableStore.getArchiveRootDir(),
      'Pendientes',
      '2026-000101__bloqueado.pdf'
    );
    const completedDir = path.join(lockableStore.getArchiveRootDir(), 'Completados');

    const res = lockableStore.updateSupply({
      orderId: ord.id,
      itemId: ord.insumos[0].id,
      cantidadRetirada: 1
    });
    expect(res.transitionedToCompleted).toBe(true);
    expect(res.order.status).toBe('completado');
    expect(res.order.pdfMovePending).toBe(true);
    expect(res.order.pdfLocation).toBe('pendiente');
    expect(res.pdfWarning).toBeDefined();
    expect(existsSync(pendingPdf)).toBe(true);
    expect(readdirSync(completedDir)).toHaveLength(0);
    expect(lockableStore.getPdfAbsolutePath(ord.id)).toBe(pendingPdf);

    locked = false;
    const reconciled = lockableStore.load();
    expect(reconciled[0].pdfMovePending).toBe(false);
    expect(reconciled[0].pdfLocation).toBe('completado');
    expect(existsSync(pendingPdf)).toBe(false);
    expect(existsSync(path.join(completedDir, '2026-000101__bloqueado.pdf'))).toBe(true);
  });

  it('recupera desde orders.bak.json cuando orders.json está corrupto sin pisar el backup', () => {
    const { order } = store.importParsedOrder(sampleParsed(), 'ok.pdf', Buffer.from('%PDF-1'));
    store.updateSupply({
      orderId: order!.id,
      itemId: order!.insumos[0].id,
      cantidadRetirada: 1
    });

    const dbPath = path.join(appDataDir, 'orders.json');
    const bakPath = path.join(appDataDir, 'orders.bak.json');
    const validBakBefore = readFileSync(bakPath, 'utf-8');

    writeFileSync(dbPath, '{ json roto !!!', 'utf-8');

    const recovered = store.load();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].id).toBe(order!.id);
    expect(readFileSync(bakPath, 'utf-8')).toBe(validBakBefore);

    const corruptFiles = readdirSync(appDataDir).filter((f) =>
      f.startsWith('orders.corrupt-')
    );
    expect(corruptFiles.length).toBe(1);
  });

  it('tolera fechas mal formadas en purgeExpired sin romper load()', () => {
    const { order } = store.importParsedOrder(sampleParsed());
    const malformed: Order = {
      ...order!,
      status: 'completado',
      completedAt: 'fecha-rota',
      expiresAt: null
    };
    store.save([malformed]);

    const loaded = store.load(new Date('2027-01-01T00:00:00.000Z'));
    expect(loaded).toHaveLength(1);
  });

  it('conserva pedidos completos hasta 3 meses y borra registro y PDF de Completados al vencer', () => {
    const tImport = new Date('2026-11-30T10:00:00.000Z');
    const pdfBytes = Buffer.from('%PDF-1.4 sample');
    const { order } = store.importParsedOrder(
      sampleParsed({ insumos: [{ detalle: 'item', cantidadPedida: 1 }] }),
      'order.pdf',
      pdfBytes,
      tImport
    );
    const ord = order!;

    const tComplete = new Date('2026-11-30T12:00:00.000Z');
    const res = store.updateSupply(
      { orderId: ord.id, itemId: ord.insumos[0].id, cantidadRetirada: 1 },
      tComplete
    );
    expect(res.order.expiresAt).toBe('2027-02-28T12:00:00.000Z');

    const completedPdfPath = store.getPdfAbsolutePath(ord.id)!;
    expect(completedPdfPath).toBe(
      path.join(store.getArchiveRootDir(), 'Completados', '2026-000101__order.pdf')
    );
    expect(existsSync(completedPdfPath)).toBe(true);

    const stillPresent = store.load(new Date('2027-02-27T12:00:00.000Z'));
    expect(stillPresent).toHaveLength(1);
    expect(existsSync(completedPdfPath)).toBe(true);

    const purged = store.load(new Date('2027-02-28T12:00:00.000Z'));
    expect(purged).toHaveLength(0);
    expect(existsSync(completedPdfPath)).toBe(false);
  });

  it('si falla save() al importar y además falla devolver el PDF, lo conserva en Pendientes sin borrarlo', () => {
    const sourcePdf = path.join(downloadsDir, 'orden-unica.pdf');
    const pdfBytes = Buffer.from('%PDF-1.4 unica');
    writeFileSync(sourcePdf, pdfBytes);

    const failingStore = new OrderStore(appDataDir, {
      renameFile: (src, dest) => {
        if (src.includes('Ordenes') && dest.includes('DescargasSimuladas')) {
          const err = new Error('EBUSY: rollback locked') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        }
        renameSync(src, dest);
      }
    });
    vi.spyOn(failingStore, 'save').mockImplementation(() => {
      throw new Error('Disco lleno');
    });

    expect(() =>
      failingStore.importParsedOrder(sampleParsed(), 'orden-unica.pdf', pdfBytes, new Date(), {
        sourceFilePath: sourcePdf,
        moveSourceFile: true
      })
    ).toThrow(/Disco lleno/);

    const preservedPath = path.join(
      appDataDir,
      'Ordenes',
      'Pendientes',
      '2026-000101__orden-unica.pdf'
    );
    expect(existsSync(preservedPath)).toBe(true);
    expect(readFileSync(preservedPath)).toEqual(pdfBytes);
  });

  it('si falla save() al importar devuelve el PDF movido a su carpeta de origen', () => {
    const sourcePdf = path.join(downloadsDir, 'orden-vuelve.pdf');
    const pdfBytes = Buffer.from('%PDF-1.4 vuelve');
    writeFileSync(sourcePdf, pdfBytes);
    vi.spyOn(store, 'save').mockImplementation(() => {
      throw new Error('Disco lleno');
    });

    expect(() =>
      store.importParsedOrder(sampleParsed(), 'orden-vuelve.pdf', pdfBytes, new Date(), {
        sourceFilePath: sourcePdf,
        moveSourceFile: true
      })
    ).toThrow(/Disco lleno/);

    expect(existsSync(sourcePdf)).toBe(true);
    expect(readFileSync(sourcePdf)).toEqual(pdfBytes);
    expect(readdirSync(path.join(appDataDir, 'Ordenes', 'Pendientes'))).toHaveLength(0);
  });

  it('si falla save() en updateSupply revierte el PDF a Pendientes y no cambia la base', () => {
    const ord = store.importParsedOrder(
      sampleParsed({ insumos: [{ detalle: 'item', cantidadPedida: 1 }] }),
      'revertir.pdf',
      Buffer.from('%PDF-REVERT')
    ).order!;
    const pendingPdf = path.join(
      store.getArchiveRootDir(),
      'Pendientes',
      '2026-000101__revertir.pdf'
    );
    const completedPdf = path.join(
      store.getArchiveRootDir(),
      'Completados',
      '2026-000101__revertir.pdf'
    );
    expect(existsSync(pendingPdf)).toBe(true);

    const saveSpy = vi.spyOn(store, 'save').mockImplementation(() => {
      throw new Error('Disco lleno');
    });
    expect(() =>
      store.updateSupply({
        orderId: ord.id,
        itemId: ord.insumos[0].id,
        cantidadRetirada: 1
      })
    ).toThrow(/Disco lleno/);
    saveSpy.mockRestore();

    expect(existsSync(pendingPdf)).toBe(true);
    expect(existsSync(completedPdf)).toBe(false);
    const reloaded = store.load();
    expect(reloaded[0].status).toBe('pendiente');
    expect(reloaded[0].pdfLocation).toBe('pendiente');
    expect(store.getPdfAbsolutePath(ord.id)).toBe(pendingPdf);
  });

  it('encuentra un PDF movido a mano a la otra carpeta y load() reconcilia pdfLocation', () => {
    const ord = store.importParsedOrder(
      sampleParsed(),
      'movido.pdf',
      Buffer.from('%PDF-MOVIDO')
    ).order!;
    const pendingPdf = path.join(
      store.getArchiveRootDir(),
      'Pendientes',
      '2026-000101__movido.pdf'
    );
    const completedPdf = path.join(
      store.getArchiveRootDir(),
      'Completados',
      '2026-000101__movido.pdf'
    );

    renameSync(pendingPdf, completedPdf);

    expect(store.getPdfAbsolutePath(ord.id)).toBe(completedPdf);
    const stored = JSON.parse(readFileSync(path.join(appDataDir, 'orders.json'), 'utf-8'));
    expect(stored.orders[0].pdfLocation).toBe('completado');
    expect(store.load()[0].pdfLocation).toBe('completado');
  });

  it('no adopta un PDF de otra carpeta si otro pedido usa el mismo nombre de archivo', () => {
    const a = store.importParsedOrder(
      sampleParsed({ numeroOrden: '2026-000100' }),
      'a.pdf',
      Buffer.from('%PDF-A')
    ).order!;
    const b = store.importParsedOrder(
      sampleParsed({ numeroOrden: '2026-000200' }),
      'b.pdf',
      Buffer.from('%PDF-B')
    ).order!;
    const completedDir = path.join(store.getArchiveRootDir(), 'Completados');
    writeFileSync(path.join(completedDir, 'Reporte.pdf'), Buffer.from('%PDF-B-REAL'));
    store.save([
      { ...a, storedPdfFile: 'Reporte.pdf', pdfLocation: 'pendiente' },
      { ...b, storedPdfFile: 'Reporte.pdf', pdfLocation: 'completado' }
    ]);

    expect(store.getPdfAbsolutePath(a.id)).toBeNull();
    expect(store.getPdfAbsolutePath(b.id)).toBe(path.join(completedDir, 'Reporte.pdf'));
    expect(store.load().find((o) => o.id === a.id)?.pdfLocation).toBe('pendiente');
  });

  it('ante un error transitorio de E/S (EPERM) al leer orders.json no lo cuarentena ni lo pisa', () => {
    store.importParsedOrder(sampleParsed(), 'ok.pdf', Buffer.from('%PDF-1'));
    const dbPath = path.join(appDataDir, 'orders.json');
    const before = readFileSync(dbPath, 'utf-8');

    let failReads = true;
    const flakyStore = new OrderStore(appDataDir, {
      readTextFile: (target) => {
        if (failReads && path.resolve(target) === path.resolve(dbPath)) {
          const err = new Error(
            'EPERM: operation not permitted, open orders.json'
          ) as NodeJS.ErrnoException;
          err.code = 'EPERM';
          throw err;
        }
        return readFileSync(target, 'utf-8');
      }
    });

    expect(() => flakyStore.load()).toThrow(/EPERM/);
    expect(() =>
      flakyStore.importParsedOrder(
        sampleParsed({ numeroOrden: '2026-099999' }),
        'otro.pdf',
        Buffer.from('%PDF-2')
      )
    ).toThrow(/EPERM/);

    expect(existsSync(dbPath)).toBe(true);
    expect(readFileSync(dbPath, 'utf-8')).toBe(before);
    expect(
      readdirSync(appDataDir).filter((f) => f.startsWith('orders.corrupt-'))
    ).toHaveLength(0);

    failReads = false;
    expect(flakyStore.load()).toHaveLength(1);
  });

  it('deleteOrder no borra el PDF si falla save()', () => {
    const ord = store.importParsedOrder(
      sampleParsed(),
      'borrar.pdf',
      Buffer.from('%PDF-DEL')
    ).order!;
    const pdfPath = store.getPdfAbsolutePath(ord.id)!;
    vi.spyOn(store, 'save').mockImplementation(() => {
      throw new Error('Disco lleno');
    });

    expect(() => store.deleteOrder(ord.id)).toThrow(/Disco lleno/);
    expect(existsSync(pdfPath)).toBe(true);
  });

  it('sanitiza nombres reservados de Windows y rechaza fechas inválidas de calendario', () => {
    const { order } = store.importParsedOrder(
      sampleParsed({ numeroOrden: '' }),
      'CON.pdf',
      Buffer.from('%PDF-CON')
    );
    expect(order?.storedPdfFile).not.toMatch(/^CON\.pdf$/i);
    expect(existsSync(store.getPdfAbsolutePath(order!.id)!)).toBe(true);

    expect(normalizeDateToDisplayAndIso('31/02/2026').fechaIso).toBe('');
    expect(normalizeDateToDisplayAndIso('13/45/2026').fechaIso).toBe('');
    expect(normalizeDateToDisplayAndIso('29/02/2024').fechaIso).toBe('2024-02-29');
    expect(normalizeDateToDisplayAndIso('29/02/2026').fechaIso).toBe('');

    expect(addCalendarMonths('2023-11-30T08:30:00.000Z', 3)).toBe(
      '2024-02-29T08:30:00.000Z'
    );
    expect(addCalendarMonths('2026-01-31T08:30:00.000Z', 1)).toBe(
      '2026-02-28T08:30:00.000Z'
    );
  });

  it('trunca nombres de PDF extremadamente largos para evitar MAX_PATH en Windows', () => {
    const veryLongName = `${'ORDEN_CON_NOMBRE_MUY_LARGO_'.repeat(8)}FINAL.pdf`;
    const { order } = store.importParsedOrder(
      sampleParsed({ numeroOrden: '2026-000777' }),
      veryLongName,
      Buffer.from('%PDF-LONG')
    );
    expect(order?.storedPdfFile).toBeDefined();
    expect(order!.storedPdfFile!.length).toBeLessThanOrEqual(115);
    expect(order!.storedPdfFile!.endsWith('.pdf')).toBe(true);
    expect(existsSync(store.getPdfAbsolutePath(order!.id)!)).toBe(true);
  });
});
