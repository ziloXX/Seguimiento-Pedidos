import { readFile } from 'node:fs/promises';
import type * as PdfJsTypes from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  normalizeDateToDisplayAndIso,
  roundQty,
  type ParsedOrderPdf
} from '../shared/types.ts';

class MinimalDOMMatrix {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;

  constructor(init?: number[] | string) {
    if (Array.isArray(init)) {
      if (init.length === 6) {
        [this.a, this.b, this.c, this.d, this.e, this.f] = init;
      } else if (init.length === 16) {
        this.a = init[0];
        this.b = init[1];
        this.c = init[4];
        this.d = init[5];
        this.e = init[12];
        this.f = init[13];
      }
    }
  }

  get m11(): number { return this.a; }
  set m11(v: number) { this.a = v; }
  get m12(): number { return this.b; }
  set m12(v: number) { this.b = v; }
  get m21(): number { return this.c; }
  set m21(v: number) { this.c = v; }
  get m22(): number { return this.d; }
  set m22(v: number) { this.d = v; }
  get m41(): number { return this.e; }
  set m41(v: number) { this.e = v; }
  get m42(): number { return this.f; }
  set m42(v: number) { this.f = v; }
  get is2D(): boolean { return true; }
  get isIdentity(): boolean {
    return (
      this.a === 1 &&
      this.b === 0 &&
      this.c === 0 &&
      this.d === 1 &&
      this.e === 0 &&
      this.f === 0
    );
  }

  multiplySelf(other: Partial<MinimalDOMMatrix>): this {
    const oa = other.a ?? 1;
    const ob = other.b ?? 0;
    const oc = other.c ?? 0;
    const od = other.d ?? 1;
    const oe = other.e ?? 0;
    const of_ = other.f ?? 0;

    const na = this.a * oa + this.c * ob;
    const nb = this.b * oa + this.d * ob;
    const nc = this.a * oc + this.c * od;
    const nd = this.b * oc + this.d * od;
    const ne = this.a * oe + this.c * of_ + this.e;
    const nf = this.b * oe + this.d * of_ + this.f;

    this.a = na;
    this.b = nb;
    this.c = nc;
    this.d = nd;
    this.e = ne;
    this.f = nf;
    return this;
  }

  preMultiplySelf(other: Partial<MinimalDOMMatrix>): this {
    const oa = other.a ?? 1;
    const ob = other.b ?? 0;
    const oc = other.c ?? 0;
    const od = other.d ?? 1;
    const oe = other.e ?? 0;
    const of_ = other.f ?? 0;

    const na = oa * this.a + oc * this.b;
    const nb = ob * this.a + od * this.b;
    const nc = oa * this.c + oc * this.d;
    const nd = ob * this.c + od * this.d;
    const ne = oa * this.e + oc * this.f + oe;
    const nf = ob * this.e + od * this.f + of_;

    this.a = na;
    this.b = nb;
    this.c = nc;
    this.d = nd;
    this.e = ne;
    this.f = nf;
    return this;
  }

  translateSelf(tx = 0, ty = 0): this {
    this.e = this.a * tx + this.c * ty + this.e;
    this.f = this.b * tx + this.d * ty + this.f;
    return this;
  }

  scaleSelf(sx = 1, sy = sx): this {
    this.a *= sx;
    this.b *= sx;
    this.c *= sy;
    this.d *= sy;
    return this;
  }

  invertSelf(): this {
    const det = this.a * this.d - this.b * this.c;
    if (!det) {
      this.a = Number.NaN;
      this.b = Number.NaN;
      this.c = Number.NaN;
      this.d = Number.NaN;
      this.e = Number.NaN;
      this.f = Number.NaN;
      return this;
    }
    const na = this.d / det;
    const nb = -this.b / det;
    const nc = -this.c / det;
    const nd = this.a / det;
    const ne = (this.c * this.f - this.d * this.e) / det;
    const nf = (this.b * this.e - this.a * this.f) / det;
    this.a = na;
    this.b = nb;
    this.c = nc;
    this.d = nd;
    this.e = ne;
    this.f = nf;
    return this;
  }

  transformPoint(pt: { x?: number; y?: number } = {}): {
    x: number;
    y: number;
    z: number;
    w: number;
  } {
    const x = pt.x ?? 0;
    const y = pt.y ?? 0;
    return {
      x: this.a * x + this.c * y + this.e,
      y: this.b * x + this.d * y + this.f,
      z: 0,
      w: 1
    };
  }
}

class MinimalImageData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(Math.max(0, width * height * 4));
  }
}

class MinimalPath2D {}

function ensurePdfGlobals(): void {
  const g = globalThis as Record<string, unknown>;
  if (!g.DOMMatrix) {
    g.DOMMatrix = MinimalDOMMatrix;
  }
  if (!g.ImageData) {
    g.ImageData = MinimalImageData;
  }
  if (!g.Path2D) {
    g.Path2D = MinimalPath2D;
  }
}

let pdfjsPromise: Promise<typeof PdfJsTypes> | null = null;

async function getPdfJs(): Promise<typeof PdfJsTypes> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      ensurePdfGlobals();
      const [pdfjsLib, pdfjsWorker] = await Promise.all([
        import('pdfjs-dist/legacy/build/pdf.mjs'),
        import('pdfjs-dist/legacy/build/pdf.worker.mjs')
      ]);
      // Registra el worker en memoria para evitar import() dinámico contra rutas dentro de app.asar
      (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;
      return pdfjsLib;
    })();
  }
  return pdfjsPromise;
}

export interface PositionedText {
  str: string;
  x: number;
  y: number;
}

interface SupplyDraft {
  detalle: string;
  cantidadPedida: number;
}

const MAX_MULTILINE_GAP_PT = 18;

function collapseSpaces(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function parseQuantity(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned || !/^[\d.,]+$/.test(cleaned)) {
    return null;
  }

  let normalized = cleaned;
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    if (/,\d{1,2}$/.test(cleaned)) {
      normalized = cleaned.replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if ((cleaned.match(/\./g) ?? []).length > 1) {
    const parts = cleaned.split('.');
    const last = parts.pop() ?? '';
    normalized = `${parts.join('')}.${last}`;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  return roundQty(parsed);
}

function groupItemsByY(items: PositionedText[], tolerance = 2.5): PositionedText[][] {
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > tolerance) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const rows: Array<{ y: number; items: PositionedText[] }> = [];
  for (const item of sorted) {
    const existing = rows.find((row) => Math.abs(row.y - item.y) <= tolerance);
    if (existing) {
      existing.items.push(item);
    } else {
      rows.push({ y: item.y, items: [item] });
    }
  }

  return rows.map((row) => row.items.sort((a, b) => a.x - b.x));
}

function extractHeaderMetadata(items: PositionedText[]): {
  numeroOrden: string;
  fecha: string;
  fechaIso: string;
  razonSocial: string;
  descripcion: string;
} {
  // 1. Número Orden Provisión
  let numeroOrden = '';
  const numLabel = items.find((i) => /n[úu]mero\s+orden\s+provisi[óo]n/i.test(i.str));
  if (numLabel) {
    const candidate = items
      .filter(
        (i) =>
          i.x >= numLabel.x - 40 &&
          i.y <= numLabel.y - 3 &&
          i.y >= numLabel.y - 30 &&
          /\d{4}-\d+/.test(i.str)
      )
      .sort((a, b) => b.y - a.y)[0];
    if (candidate) {
      const m = candidate.str.match(/\d{4}-\d+/);
      if (m) numeroOrden = m[0].trim();
    }
  }
  if (!numeroOrden) {
    const fallback = items.find(
      (i) => i.x > 350 && i.y > 700 && /^\d{4}-\d{4,}$/.test(i.str.trim())
    );
    if (fallback) {
      numeroOrden = fallback.str.trim();
    }
  }

  // 2. Fecha
  let rawFecha = '';
  const fechaLabel = items.find(
    (i) => i.x > 350 && i.y > 700 && /^fecha$/i.test(i.str.trim())
  );
  if (fechaLabel) {
    const candidate = items
      .filter(
        (i) =>
          i.x >= fechaLabel.x - 50 &&
          i.y <= fechaLabel.y - 3 &&
          i.y >= fechaLabel.y - 25 &&
          /\d{1,2}\/\d{1,2}\/\d{4}/.test(i.str)
      )
      .sort((a, b) => b.y - a.y)[0];
    if (candidate) {
      const m = candidate.str.match(/\d{1,2}\/\d{1,2}\/\d{4}/);
      if (m) rawFecha = m[0];
    }
  }
  if (!rawFecha) {
    const fallback = items.find(
      (i) => i.x > 350 && i.y > 700 && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(i.str.trim())
    );
    if (fallback) {
      rawFecha = fallback.str.trim();
    }
  }
  const { fecha, fechaIso } = normalizeDateToDisplayAndIso(rawFecha);

  // 3. Razón Social
  let razonSocial = '';
  const razonLabel = items.find((i) =>
    /^raz[óo]n\s+social(?::|\s*:?\s+.+)?$/i.test(i.str.trim())
  );
  if (razonLabel) {
    const inlineSuffix = razonLabel.str
      .trim()
      .replace(/^raz[óo]n\s+social:?\s*/i, '')
      .split(/\bCUIT:?/i)[0]
      .trim();
    const sameRowCuit = items.find(
      (i) =>
        Math.abs(i.y - razonLabel.y) <= 3.5 &&
        i.x > razonLabel.x + 30 &&
        /^cuit:?$/i.test(i.str.trim())
    );
    const maxX = sameRowCuit ? sameRowCuit.x - 5 : Number.POSITIVE_INFINITY;
    const razonParts = items
      .filter(
        (i) =>
          Math.abs(i.y - razonLabel.y) <= 3.5 &&
          i.x > razonLabel.x + 30 &&
          i.x < maxX
      )
      .sort((a, b) => a.x - b.x)
      .map((i) => i.str);
    razonSocial = collapseSpaces([inlineSuffix, ...razonParts].join(' '));
  }

  // 4. Descripción
  let descripcion = '';
  const descLabel = items.find((i) => /^descripci[óo]n:?$/i.test(i.str.trim()));
  if (descLabel) {
    const cuentasLabel = items
      .filter((i) => i.y < descLabel.y && /^cuentas\s+imputadas:?$/i.test(i.str.trim()))
      .sort((a, b) => b.y - a.y)[0];
    const lowerBoundY = cuentasLabel ? cuentasLabel.y : descLabel.y - 100;

    const descItems = items.filter(
      (i) => i.x >= descLabel.x + 35 && i.y <= descLabel.y + 3 && i.y > lowerBoundY + 3
    );

    const lines = groupItemsByY(descItems, 2.5)
      .map((lineItems) => collapseSpaces(lineItems.map((t) => t.str).join(' ')))
      .filter((line) => line.length > 0);
    descripcion = lines.join('\n');
  }

  return {
    numeroOrden,
    fecha,
    fechaIso,
    razonSocial,
    descripcion
  };
}

function parseTableRowsOnPage(
  items: PositionedText[],
  upperY: number,
  lowerY: number,
  xDetMin: number,
  xDestMin: number,
  drafts: SupplyDraft[]
): void {
  const tableItems = items.filter(
    (i) => i.y < upperY && i.y > lowerY && i.x < xDestMin
  );
  const rows = groupItemsByY(tableItems, 2.5);
  let lastRowY: number | null = null;

  for (const rowItems of rows) {
    const rowY = rowItems[0]?.y ?? 0;
    const qtyText = collapseSpaces(
      rowItems
        .filter((i) => i.x < xDetMin)
        .map((i) => i.str)
        .join(' ')
    );
    const detalleText = collapseSpaces(
      rowItems
        .filter((i) => i.x >= xDetMin && i.x < xDestMin)
        .map((i) => i.str)
        .join(' ')
    );

    const parsedQty = qtyText ? parseQuantity(qtyText) : null;

    if (parsedQty !== null) {
      drafts.push({
        cantidadPedida: parsedQty,
        detalle: detalleText
      });
      lastRowY = rowY;
    } else if (
      detalleText &&
      drafts.length > 0 &&
      lastRowY !== null &&
      lastRowY - rowY <= MAX_MULTILINE_GAP_PT
    ) {
      // Continuación multilínea inmediatamente debajo de la fila anterior
      const last = drafts[drafts.length - 1];
      last.detalle = collapseSpaces(`${last.detalle} ${detalleText}`);
      lastRowY = rowY;
    }
  }
}

function isEmptyZeroRow(row: SupplyDraft): boolean {
  if (row.cantidadPedida !== 0) return false;
  const trimmed = row.detalle.trim();
  return trimmed === '' || /^[0.,\s]+$/.test(trimmed);
}

const SIRVASE_RE = /s[íi]rvase\s+entr[ae]gar/i;
const CONTINUATION_DEFAULT_UPPER_Y = 720;

/**
 * Límite superior de la tabla en una página de continuación. Si la página repite el
 * encabezado de tabla ("Sírvase entregar" y/o "Cantidad | Detalle | Destino"), solo se
 * consideran las filas que están debajo de esos encabezados.
 */
function continuationUpperY(items: PositionedText[]): number {
  const repeatedSirvase = items
    .filter((i) => SIRVASE_RE.test(i.str))
    .sort((a, b) => b.y - a.y)[0];

  const isColumnHeader = (i: PositionedText): boolean =>
    /^(cantidad|detalle|destino)$/i.test(i.str.trim());

  if (repeatedSirvase) {
    const headerBand = items.filter(
      (i) =>
        isColumnHeader(i) &&
        i.y <= repeatedSirvase.y - 1 &&
        i.y >= repeatedSirvase.y - 25
    );
    const headerRow =
      headerBand.find((i) => /^detalle$/i.test(i.str.trim())) ??
      headerBand.sort((a, b) => a.y - b.y)[0];
    if (headerRow) {
      return headerRow.y - 2;
    }
    // Encabezado "Sírvase entregar" repetido sin fila de columnas reconocible
    return repeatedSirvase.y - 12;
  }

  const repeatedDetalle = items
    .filter((i) => /^detalle$/i.test(i.str.trim()))
    .sort((a, b) => b.y - a.y)[0];
  if (repeatedDetalle) {
    return repeatedDetalle.y - 2;
  }

  // Debajo de encabezado general repetido en páginas de continuación
  return CONTINUATION_DEFAULT_UPPER_Y;
}

export function extractInsumosFromPages(
  pagesItems: PositionedText[][]
): Array<{ detalle: string; cantidadPedida: number }> {
  let tableStartPage = -1;
  let markerItem: PositionedText | undefined;

  for (let p = 0; p < pagesItems.length; p += 1) {
    const found = pagesItems[p].find((i) => SIRVASE_RE.test(i.str));
    if (found) {
      // La tabla arranca en la PRIMERA página con el encabezado; si se repite en
      // páginas de continuación no hay que descartar las anteriores.
      tableStartPage = p;
      markerItem = found;
      break;
    }
  }

  const drafts: SupplyDraft[] = [];

  if (tableStartPage >= 0 && markerItem) {
    const startPageItems = pagesItems[tableStartPage];
    const headerBand = startPageItems.filter(
      (i) => i.y <= markerItem.y - 1 && i.y >= markerItem.y - 25
    );
    const cantidadHeader = headerBand.find((i) => /^cantidad$/i.test(i.str.trim()));
    const detalleHeader = headerBand.find((i) => /^detalle$/i.test(i.str.trim()));
    const destinoHeader = headerBand.find((i) => /^destino$/i.test(i.str.trim()));

    const xDetMin = detalleHeader ? detalleHeader.x - 2 : 61;
    const xDestMin = destinoHeader ? destinoHeader.x - 5 : 262;
    const headerY = detalleHeader?.y ?? cantidadHeader?.y ?? markerItem.y - 10;

    for (let p = tableStartPage; p < pagesItems.length; p += 1) {
      const items = pagesItems[p];
      let upperY = headerY - 2;

      if (p > tableStartPage) {
        upperY = continuationUpperY(items);
      }

      const totalItem = items
        .filter(
          (i) => i.y < upperY && i.x > 350 && /^total:?$/i.test(i.str.trim())
        )
        .sort((a, b) => b.y - a.y)[0];

      const footerItem = items
        .filter(
          (i) =>
            i.y < upperY &&
            (/^sistema\s+administrativo/i.test(i.str.trim()) ||
              /^p[áa]gina:?$/i.test(i.str.trim()))
        )
        .sort((a, b) => b.y - a.y)[0];

      const lowerY = totalItem
        ? totalItem.y + 2
        : footerItem
          ? Math.max(40, footerItem.y + 8)
          : 40;

      parseTableRowsOnPage(items, upperY, lowerY, xDetMin, xDestMin, drafts);

      if (totalItem) {
        break;
      }
    }
  }

  return drafts.filter((row) => !isEmptyZeroRow(row));
}

function toFriendlyPdfError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (/password/i.test(msg)) {
    return new Error('El PDF está protegido con contraseña y no se pudo abrir.');
  }
  if (/invalid pdf|missing pdf|corrupt|stream must have data/i.test(msg)) {
    return new Error('El archivo no es un PDF válido o está dañado.');
  }
  if (err instanceof Error) {
    return err;
  }
  return new Error('No se pudo leer el archivo PDF.');
}

export async function parseOrderPdfBuffer(buffer: Uint8Array | Buffer): Promise<ParsedOrderPdf> {
  const pdfjsLib = await getPdfJs();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useWorkerFetch: false,
    disableFontFace: true,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS
  });

  let doc: Awaited<typeof loadingTask.promise>;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    throw toFriendlyPdfError(err);
  }

  try {
    if (doc.numPages < 1) {
      throw new Error('El archivo PDF no contiene páginas.');
    }

    const pagesItems: PositionedText[][] = [];
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const positioned: PositionedText[] = [];

      for (const rawItem of textContent.items) {
        if (
          rawItem &&
          typeof rawItem === 'object' &&
          'str' in rawItem &&
          typeof rawItem.str === 'string' &&
          'transform' in rawItem &&
          Array.isArray(rawItem.transform) &&
          rawItem.transform.length >= 6 &&
          rawItem.str.trim() !== ''
        ) {
          positioned.push({
            str: rawItem.str,
            x: Number(rawItem.transform[4]),
            y: Number(rawItem.transform[5])
          });
        }
      }
      pagesItems.push(positioned);
    }

    const header = extractHeaderMetadata(pagesItems[0]);
    const insumos = extractInsumosFromPages(pagesItems);

    if (!header.razonSocial && insumos.length === 0) {
      throw new Error('El archivo no parece ser una Orden de Provisión válida.');
    }

    if (insumos.length === 0) {
      throw new Error(
        'No se encontraron insumos en el PDF. Verificá que sea una Orden de Provisión válida.'
      );
    }

    return {
      numeroOrden: header.numeroOrden,
      fecha: header.fecha,
      fechaIso: header.fechaIso,
      razonSocial: header.razonSocial || 'Proveedor sin especificar',
      descripcion: header.descripcion,
      insumos
    };
  } finally {
    await doc.destroy();
  }
}

export async function parseOrderPdfFile(filePath: string): Promise<ParsedOrderPdf> {
  const bytes = await readFile(filePath);
  return parseOrderPdfBuffer(bytes);
}
