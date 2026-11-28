import { describe, expect, it } from 'vitest';
import {
  extractInsumosFromPages,
  parseOrderPdfBuffer,
  type PositionedText
} from '../electron/pdfParser.ts';

interface PdfTextEntry {
  text: string;
  x: number;
  y: number;
}

function escapePdfLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildSyntheticPdf(pages: PdfTextEntry[][]): Buffer {
  const objects: string[] = [];
  const pageCount = pages.length;
  const pageObjIds: number[] = [];

  // 1: Catalog, 2: Pages, 3: Font
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n');
  const firstPageId = 4;
  for (let i = 0; i < pageCount; i += 1) {
    pageObjIds.push(firstPageId + i * 2);
  }
  objects.push(
    `2 0 obj << /Type /Pages /Count ${pageCount} /Kids [${pageObjIds
      .map((id) => `${id} 0 R`)
      .join(' ')}] >> endobj\n`
  );
  objects.push(
    '3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n'
  );

  for (let i = 0; i < pageCount; i += 1) {
    const pageId = firstPageId + i * 2;
    const contentId = pageId + 1;
    const textOps = pages[i]
      .map(
        (e) =>
          `BT /F1 10 Tf 1 0 0 1 ${e.x} ${e.y} Tm (${escapePdfLiteral(e.text)}) Tj ET`
      )
      .join('\n');

    objects.push(
      `${pageId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 841] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >> endobj\n`
    );
    objects.push(
      `${contentId} 0 obj << /Length ${Buffer.byteLength(textOps, 'latin1')} >> stream\n${textOps}\nendstream endobj\n`
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function buildDemoOrderHeader(opts: {
  numeroOrden: string;
  fecha: string;
  razonSocial: string;
  descripcionLines: string[];
}): PdfTextEntry[] {
  const entries: PdfTextEntry[] = [
    { text: 'Número Orden Provisión', x: 461, y: 796 },
    { text: opts.numeroOrden, x: 458, y: 780 },
    { text: 'Fecha', x: 495, y: 769 },
    { text: opts.fecha, x: 478, y: 757 },
    { text: 'Organismo Ejemplo', x: 218, y: 785 },
    { text: 'ORDEN DE PROVISION', x: 200, y: 727 },
    { text: 'Razón Social:', x: 155, y: 709 },
    { text: opts.razonSocial, x: 245, y: 709 },
    { text: 'Descripción', x: 35, y: 608 }
  ];

  opts.descripcionLines.forEach((line, idx) => {
    entries.push({ text: line, x: 110, y: 608 - idx * 10 });
  });

  const cuentasY = 608 - Math.max(1, opts.descripcionLines.length) * 10 - 12;
  entries.push({ text: 'Cuentas Imputadas:', x: 30, y: cuentasY });
  return entries;
}

describe('parseOrderPdfBuffer - Formato Orden de Provisión (datos sintéticos)', () => {
  it('extrae orden simple normalizando fecha de 1 dígito y conservando solo Cantidad y Detalle', async () => {
    const pdf = buildSyntheticPdf([
      [
        ...buildDemoOrderHeader({
          numeroOrden: '2026-000101',
          fecha: '5/11/2026',
          razonSocial: 'DISTRIBUIDORA EJEMPLO SRL',
          descripcionLines: ['solicitado por área obras']
        }),
        { text: 'Sírvase entragar conforme a las condiciones antes detalladas, lo siguiente:', x: 30, y: 552 },
        { text: 'Cantidad', x: 29, y: 543 },
        { text: 'Detalle', x: 63, y: 543 },
        { text: 'Destino', x: 267, y: 543 },
        { text: '6.00', x: 49, y: 531 },
        { text: 'CAÑOS PVC 250MM', x: 63, y: 531 },
        { text: '0', x: 267, y: 531 },
        { text: '1,500.00', x: 520, y: 531 },
        { text: 'Total:', x: 449, y: 510 },
        { text: '$ 1,500.00', x: 510, y: 510 }
      ]
    ]);

    const parsed = await parseOrderPdfBuffer(pdf);
    expect(parsed).toEqual({
      numeroOrden: '2026-000101',
      fecha: '05/11/2026',
      fechaIso: '2026-11-05',
      razonSocial: 'DISTRIBUIDORA EJEMPLO SRL',
      descripcion: 'solicitado por área obras',
      insumos: [
        {
          cantidadPedida: 6,
          detalle: 'CAÑOS PVC 250MM'
        }
      ]
    });
  });

  it('conserva descripción multilínea y descarta fila final vacía de todos 0', async () => {
    const pdf = buildSyntheticPdf([
      [
        ...buildDemoOrderHeader({
          numeroOrden: '2026-000102',
          fecha: '06/11/2026',
          razonSocial: 'SERVICIOS DEMO S.A.',
          descripcionLines: ['PRESUPUESTO 1234 4/11', 'SECTOR MANTENIMIENTO']
        }),
        { text: 'Sírvase entragar conforme a las condiciones antes detalladas, lo siguiente:', x: 30, y: 543 },
        { text: 'Cantidad', x: 29, y: 534 },
        { text: 'Detalle', x: 63, y: 534 },
        { text: 'Destino', x: 267, y: 534 },
        { text: '1.00', x: 49, y: 521 },
        { text: 'REPARACION BOMBA HIDRAULICA', x: 63, y: 521 },
        { text: '0', x: 267, y: 521 },
        { text: '0.00', x: 49, y: 510 },
        { text: '0', x: 267, y: 510 },
        { text: 'Total:', x: 449, y: 497 }
      ]
    ]);

    const parsed = await parseOrderPdfBuffer(pdf);
    expect(parsed).toEqual({
      numeroOrden: '2026-000102',
      fecha: '06/11/2026',
      fechaIso: '2026-11-06',
      razonSocial: 'SERVICIOS DEMO S.A.',
      descripcion: 'PRESUPUESTO 1234 4/11\nSECTOR MANTENIMIENTO',
      insumos: [
        {
          cantidadPedida: 1,
          detalle: 'REPARACION BOMBA HIDRAULICA'
        }
      ]
    });
  });

  it('une insumo con descripción multilínea y maneja múltiples ítems con acentos', async () => {
    const pdf = buildSyntheticPdf([
      [
        ...buildDemoOrderHeader({
          numeroOrden: '2026-000103',
          fecha: '06/11/2026',
          razonSocial: 'FERRETERIA CENTRAL SRL',
          descripcionLines: ['para taller movilidad Nº4']
        }),
        { text: 'Sírvase entragar lo siguiente:', x: 30, y: 552 },
        { text: 'Cantidad', x: 29, y: 543 },
        { text: 'Detalle', x: 63, y: 543 },
        { text: 'Destino', x: 267, y: 543 },
        { text: '1.00', x: 49, y: 531 },
        { text: 'bidón x 20 l aceite hidráulico (uso pesado)', x: 63, y: 531 },
        { text: 'línea industrial', x: 63, y: 523 },
        { text: '2.00', x: 49, y: 511 },
        { text: 'CORREA CAMIÓN REPARACIÓN', x: 63, y: 511 },
        { text: '3.00', x: 49, y: 499 },
        { text: 'BARRAS DE BRONCE 3 MM', x: 63, y: 499 },
        { text: 'Total:', x: 449, y: 485 }
      ]
    ]);

    const parsed = await parseOrderPdfBuffer(pdf);
    expect(parsed.insumos).toEqual([
      {
        cantidadPedida: 1,
        detalle: 'bidón x 20 l aceite hidráulico (uso pesado) línea industrial'
      },
      {
        cantidadPedida: 2,
        detalle: 'CORREA CAMIÓN REPARACIÓN'
      },
      {
        cantidadPedida: 3,
        detalle: 'BARRAS DE BRONCE 3 MM'
      }
    ]);
  });

  it('conserva ítems de servicio con cantidad 0.00 cuando tienen detalle y descarta fila vacía 0.00', async () => {
    const pdf = buildSyntheticPdf([
      [
        ...buildDemoOrderHeader({
          numeroOrden: '2026-000104',
          fecha: '06/11/2026',
          razonSocial: 'TALLER DEMO S.R.L.',
          descripcionLines: ['REMITO 0001', '22/10', 'PARA UNIDAD Nº4']
        }),
        { text: 'Sírvase entragar lo siguiente:', x: 30, y: 533 },
        { text: 'Cantidad', x: 29, y: 523 },
        { text: 'Detalle', x: 63, y: 523 },
        { text: 'Destino', x: 267, y: 523 },
        { text: '1.00', x: 49, y: 511 },
        { text: 'KIT FRENO ESTANDAR', x: 63, y: 511 },
        { text: '0.00', x: 49, y: 500 },
        { text: '1/2HS MANO DE OBRA AJUSTE', x: 63, y: 500 },
        { text: '0.00', x: 49, y: 489 },
        { text: '0', x: 267, y: 489 },
        { text: 'Total:', x: 449, y: 476 }
      ]
    ]);

    const parsed = await parseOrderPdfBuffer(pdf);
    expect(parsed.descripcion).toBe('REMITO 0001\n22/10\nPARA UNIDAD Nº4');
    expect(parsed.insumos).toEqual([
      { cantidadPedida: 1, detalle: 'KIT FRENO ESTANDAR' },
      { cantidadPedida: 0, detalle: '1/2HS MANO DE OBRA AJUSTE' }
    ]);
  });

  it('extrae tablas de múltiples páginas sin encabezado repetido y respeta el umbral vertical de continuación', () => {
    const page1: PositionedText[] = [
      { str: 'Sírvase entragar lo siguiente:', x: 30, y: 552 },
      { str: 'Cantidad', x: 29, y: 543 },
      { str: 'Detalle', x: 63, y: 543 },
      { str: 'Destino', x: 267, y: 543 },
      { str: '2.00', x: 49, y: 530 },
      { str: 'CAÑO PVC 110', x: 63, y: 530 },
      { str: 'REFORZADO', x: 63, y: 521 },
      { str: 'OBSERVACION SUELTA', x: 63, y: 480 }
    ];
    const page2: PositionedText[] = [
      { str: '2026', x: 45, y: 780 },
      { str: 'Organismo Ejemplo', x: 100, y: 780 },
      { str: '3.00', x: 49, y: 690 },
      { str: 'CODO 90 GRADOS', x: 63, y: 690 },
      { str: 'Total:', x: 449, y: 650 },
      { str: 'Sistema Administrativo', x: 31, y: 25 }
    ];

    const insumos = extractInsumosFromPages([page1, page2]);
    expect(insumos).toEqual([
      { cantidadPedida: 2, detalle: 'CAÑO PVC 110 REFORZADO' },
      { cantidadPedida: 3, detalle: 'CODO 90 GRADOS' }
    ]);
  });

  it('extrae todas las páginas cuando la página 2 repite "Sírvase entragar" y los encabezados de columna', () => {
    const page1: PositionedText[] = [
      { str: 'Sírvase entragar conforme a las condiciones antes detalladas, lo siguiente:', x: 30, y: 552 },
      { str: 'Cantidad', x: 29, y: 543 },
      { str: 'Detalle', x: 63, y: 543 },
      { str: 'Destino', x: 267, y: 543 },
      { str: '4.00', x: 49, y: 530 },
      { str: 'INSUMO PAGINA 1 A', x: 63, y: 530 },
      { str: '1.00', x: 49, y: 515 },
      { str: 'INSUMO PAGINA 1 B', x: 63, y: 515 },
      { str: 'Sistema Administrativo - Página: 1', x: 31, y: 25 }
    ];
    const page2: PositionedText[] = [
      { str: '2026', x: 45, y: 780 },
      { str: 'Organismo Ejemplo', x: 100, y: 780 },
      { str: 'Sírvase entragar conforme a las condiciones antes detalladas, lo siguiente:', x: 30, y: 740 },
      { str: 'Cantidad', x: 29, y: 730 },
      { str: 'Detalle', x: 63, y: 730 },
      { str: 'Destino', x: 267, y: 730 },
      { str: '5.00', x: 49, y: 716 },
      { str: 'INSUMO PAGINA 2 A', x: 63, y: 716 },
      { str: '2.00', x: 49, y: 704 },
      { str: 'INSUMO PAGINA 2 B', x: 63, y: 704 },
      { str: 'Total:', x: 449, y: 685 },
      { str: 'Sistema Administrativo - Página: 2', x: 31, y: 25 }
    ];

    const insumos = extractInsumosFromPages([page1, page2]);
    expect(insumos).toEqual([
      { cantidadPedida: 4, detalle: 'INSUMO PAGINA 1 A' },
      { cantidadPedida: 1, detalle: 'INSUMO PAGINA 1 B' },
      { cantidadPedida: 5, detalle: 'INSUMO PAGINA 2 A' },
      { cantidadPedida: 2, detalle: 'INSUMO PAGINA 2 B' }
    ]);
  });

  it('rechaza un PDF válido que tiene razón social pero no contiene insumos', async () => {
    const emptyPdf = buildSyntheticPdf([
      [
        { text: 'Razón Social:', x: 155, y: 709 },
        { text: 'PROVEEDOR SIN TABLA', x: 222, y: 709 },
        { text: 'Descripción', x: 35, y: 608 },
        { text: 'sin tabla de insumos', x: 94, y: 608 }
      ]
    ]);
    await expect(parseOrderPdfBuffer(emptyPdf)).rejects.toThrow(
      /No se encontraron insumos/i
    );
  });

  it('rechaza un buffer que no es un PDF válido con mensaje claro en español', async () => {
    await expect(
      parseOrderPdfBuffer(Buffer.from('esto no es un pdf'))
    ).rejects.toThrow(/PDF válido/i);
  });
});
