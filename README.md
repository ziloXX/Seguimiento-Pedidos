# Seguidor de Pedidos

[![Descargar Windows](https://img.shields.io/badge/Windows%20Installer-.exe%20(v1.1.0)-0f766e?style=for-the-badge)](https://github.com/ziloXX/Seguimiento-Pedidos/releases/latest)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Electron](https://img.shields.io/badge/Electron-35-2b2e3a?style=for-the-badge&logo=electron&logoColor=9feaf9)](https://www.electronjs.org/)

Aplicación de escritorio para Windows diseñada para hacer el seguimiento de órdenes de provisión y retiros de insumos, pensada para trabajo real en depósito cuando los proveedores entregan pedidos de forma parcial y el resto queda pendiente de retiro.

La desarrollé para el depósito de la Maestranza Municipal de Las Rosas, donde trabajo, y hoy la usamos todos los días para controlar los pedidos a proveedores.

## Descarga para Windows

Podés descargar el instalador listo para usar (`Seguidor-de-Pedidos-Setup-1.1.0.exe`) desde la sección de **Releases**:

👉 [**Descargar última versión (Releases)**](https://github.com/ziloXX/Seguimiento-Pedidos/releases/latest)

## Funcionalidades principales

- **Importación automática de órdenes en PDF:** seleccioná uno o varios PDFs o arrastralos directamente sobre la ventana. Extrae automáticamente **Fecha**, **Razón Social**, **Descripción**, **Número de Orden** y la tabla inferior de **Insumos y Cantidades** (ignorando filas vacías en cero y conservando servicios sin cantidad fija).
- **Control de retiros parciales:** desplegá cualquier pedido para ver sus insumos y anotar con `- / +` o escritura directa (incluyendo decimales) cuánto se retiró hasta el momento.
- **Indicadores visuales claros:** los insumos completos se pintan de **verde**, mientras que los parciales muestran en **ámbar** exactamente cuánto falta retirar.
- **Archivado automático y retención de 3 meses:**
  - Al importar un PDF se mueve a `Ordenes/Pendientes/`.
  - Cuando todos los insumos de un pedido están completos, pasa a la pestaña **Registro** y su PDF se mueve automáticamente a `Ordenes/Completados/` (con opción de **Deshacer** o **Devolver a Pendientes**).
  - Al cumplirse **3 meses** desde el cierre, el pedido y su PDF archivado se eliminan automáticamente.
- **Edición, eliminación y carga manual:** podés editar cualquier pedido (conservando los retiros ya anotados), eliminarlo para liberar el número de orden, ver el PDF original o cargar pedidos manuales sin PDF.
- **Iniciar con Windows:** viene activado por defecto al instalar la aplicación y se puede activar o desactivar en cualquier momento desde el interruptor **Iniciar con Windows** en la barra lateral.

## Órdenes de ejemplo para probar la app

El repositorio incluye 5 PDFs ficticios en la carpeta [`ejemplos/`](ejemplos/) (también disponibles como paquete descargable `ejemplos-ordenes-pdf.zip` en [**Releases**](https://github.com/ziloXX/Seguimiento-Pedidos/releases/latest)) para probar todas las funciones de la aplicación sin necesidad de contar con documentos reales:

1. `01-orden-simple-ferreteria.pdf` — Orden estándar de ferretería (`5/11/2026` → normalizada a `05/11/2026`) con 3 insumos para probar retiros parciales y cierre en verde.
2. `02-orden-descripcion-multilinea-y-fila-cero.pdf` — Descripción en múltiples líneas con descarte automático de fila final vacía en `0.00`.
3. `03-orden-detalle-multilinea-y-acentos.pdf` — Insumo con detalle largo partido en 2 líneas y soporte de tildes y letra `Ñ`.
4. `04-orden-servicio-cantidad-cero.pdf` — Combinación de repuesto con cantidad fija y servicio sin cantidad (`0.00`) marcable manualmente.
5. `05-orden-aviso-retirado-y-multipagina.pdf` — Orden de 2 páginas con encabezados repetidos, cantidades altas/decimales (`20.00`, `2.50`) y descripción con `RETIRADO` para probar el aviso visual en pantalla.

> **Nota:** al importar un PDF, la aplicación mueve el archivo original a `Ordenes/Pendientes/`. Si querés conservar intactos los archivos de `ejemplos/`, importá una copia o descargá `ejemplos-ordenes-pdf.zip`.

## Stack técnico

- **Escritorio & Proceso Principal:** Electron 35, `esbuild`, `electron-builder` (instalador NSIS para Windows x64), IPC tipado con `contextBridge`.
- **Frontend:** React 19, TypeScript 5.8 (strict), Vite 7, Tailwind CSS v4, Lucide Icons.
- **Extracción de PDF:** `pdfjs-dist` con reconstrucción espacial por coordenadas `(x, y)` para encabezados y tablas multipágina.
- **Persistencia:** escritura atómica con respaldo (`orders.json` + `orders.bak.json`) y reconciliación de archivos PDF en disco.

## Desarrollo y compilación

Requisitos: Node.js 22 o superior. En Windows PowerShell usar `npm.cmd` si la política de scripts está restringida.

```powershell
# Instalar dependencias
npm.cmd install

# Verificación de tipos
npm.cmd run typecheck

# Compilar app y generar instalador Windows (.exe)
npm.cmd run build:installer
```
