# Seguidor de Pedidos

Aplicación de escritorio para Windows diseñada para hacer el seguimiento de órdenes de provisión y retiros de insumos, especialmente útil cuando los proveedores entregan pedidos de forma parcial y el resto queda pendiente de retiro.

## Descarga para Windows

Podés descargar el instalador listo para usar (`Seguidor-de-Pedidos-Setup-1.1.0.exe`) desde la sección de **Releases**:

👉 [**Descargar última versión (Releases)**](https://github.com/ziloXX/Seguimiento-Pedidos/releases/latest)

## Funcionalidades principales

- **Importación automática de órdenes en PDF:** seleccioná uno o varios PDFs o arrastralos directamente sobre la ventana. Extrae automáticamente **Fecha**, **Razón Social**, **Descripción**, **Número de Orden** y la tabla inferior de **Insumos y Cantidades** (ignorando filas vacías en cero y conservando servicios sin cantidad fija).
- **Control de retiros parciales:** desplegá cualquier pedido para ver sus insumos y anotar con `- / +` o escritura directa (incluyendo decimales) cuánto se retiró hasta el momento.
- **Indicadores visuales claros:** los insumos completos se pintan de **verde**, mientras que los parciales muestran exactamente cuánto falta retirar.
- **Archivado automático y retención de 3 meses:**
  - Al importar un PDF se mueve a `Ordenes/Pendientes/`.
  - Cuando todos los insumos de un pedido están completos, pasa a la pestaña **Registro** y su PDF se mueve automáticamente a `Ordenes/Completados/` (con opción de **Deshacer** o **Devolver a Pendientes**).
  - Al cumplirse **3 meses** desde el cierre, el pedido y su PDF archivado se eliminan automáticamente.
- **Edición, eliminación y carga manual:** podés editar cualquier pedido (conservando los retiros ya anotados), eliminarlo para liberar el número de orden, ver el PDF original o cargar pedidos manuales sin PDF.
- **Iniciar con Windows:** viene activado por defecto al instalar la aplicación y se puede activar o desactivar en cualquier momento desde el interruptor **Iniciar con Windows** en la barra lateral.

## Desarrollo y compilación

Requisitos: Node.js 22+ (en Windows PowerShell usar `npm.cmd` y `npx.cmd` si la política de scripts está restringida).

```powershell
# Instalar dependencias
npm.cmd install

# Ejecutar tests y verificación de tipos
npx.cmd tsc --noEmit
npm.cmd test

# Compilar app y generar instalador Windows (.exe)
npm.cmd run build:installer
```
