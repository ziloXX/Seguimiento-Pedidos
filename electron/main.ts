import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AutoStartStatus,
  ImportResult,
  ManualOrderInput,
  Order,
  PdfBufferPayload,
  SupplyItem,
  UpdateOrderInput,
  UpdateSupplyPayload
} from '../shared/types.ts';
import { AppSettingsStore } from './appSettings.ts';
import { parseOrderPdfBuffer, parseOrderPdfFile } from './pdfParser.ts';
import { OrderStore } from './storage.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isSmokeTest = process.argv.includes('--smoke-test');
const smokeTestPdfArg = process.argv.find((a) => a.startsWith('--smoke-test-pdf='));
const smokeTestPdfPath = smokeTestPdfArg
  ? smokeTestPdfArg.slice('--smoke-test-pdf='.length)
  : null;

let mainWindow: BrowserWindow | null = null;
let store: OrderStore;
let settingsStore: AppSettingsStore;

function getLoginItemOptions(): { path?: string; args?: string[] } {
  if (app.isPackaged) {
    return {};
  }
  return {
    path: process.execPath,
    args: [app.getAppPath()]
  };
}

function readAutoStartStatus(): AutoStartStatus {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    return { openAtLogin: false, supported: false };
  }
  if (isSmokeTest) {
    return { openAtLogin: false, supported: true };
  }
  const opts = getLoginItemOptions();
  const s = app.getLoginItemSettings(opts);
  const willLaunch =
    'executableWillLaunchAtLogin' in s ? s.executableWillLaunchAtLogin !== false : true;
  return {
    openAtLogin: Boolean(s.openAtLogin && willLaunch),
    supported: true
  };
}

function applyAutoStart(enabled: boolean): AutoStartStatus {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    return { openAtLogin: false, supported: false };
  }
  if (isSmokeTest) {
    return { openAtLogin: enabled, supported: true };
  }
  const opts = getLoginItemOptions();
  app.setLoginItemSettings({
    openAtLogin: enabled,
    ...opts
  });
  settingsStore.markAutoStartInitialized();
  return readAutoStartStatus();
}

function assertNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Parámetro inválido: ${fieldName}.`);
  }
  return value.trim();
}

function translateSystemError(err: unknown): Error {
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
    return new Error(
      'El archivo está abierto o bloqueado por otro programa. Cerralo e intentá de nuevo.'
    );
  }
  if (code === 'ENOENT') {
    return new Error('No se encontró el archivo indicado.');
  }
  return err instanceof Error ? err : new Error('Ocurrió un error inesperado.');
}

async function importPdfEntries(
  entries: Array<{
    name: string;
    bytes: Uint8Array;
    sourceFilePath?: string;
    moveSourceFile?: boolean;
  }>
): Promise<ImportResult> {
  const imported: Order[] = [];
  const duplicates: string[] = [];
  const warnings: string[] = [];
  const errors: Array<{ fileName: string; message: string }> = [];

  for (const entry of entries) {
    try {
      const parsed = await parseOrderPdfBuffer(entry.bytes);
      const outcome = store.importParsedOrder(
        parsed,
        entry.name,
        entry.bytes,
        new Date(),
        entry.sourceFilePath
          ? {
              sourceFilePath: entry.sourceFilePath,
              moveSourceFile: entry.moveSourceFile
            }
          : undefined
      );
      if (outcome.duplicate) {
        duplicates.push(
          parsed.numeroOrden
            ? `${parsed.numeroOrden} (${entry.name})`
            : entry.name
        );
      } else if (outcome.order) {
        imported.push(outcome.order);
        if (outcome.warning) {
          warnings.push(outcome.warning);
        }
      }
    } catch (err) {
      const friendly = translateSystemError(err);
      errors.push({ fileName: entry.name, message: friendly.message });
    }
  }

  return {
    imported,
    duplicates,
    warnings,
    errors,
    orders: store.load()
  };
}

async function importFromFilePaths(filePaths: string[]): Promise<ImportResult> {
  const pdfPaths = filePaths.filter(
    (p) => typeof p === 'string' && p.toLowerCase().endsWith('.pdf')
  );
  const entries: Array<{
    name: string;
    bytes: Uint8Array;
    sourceFilePath: string;
    moveSourceFile: boolean;
  }> = [];
  const readErrors: Array<{ fileName: string; message: string }> = [];

  for (const filePath of pdfPaths) {
    try {
      const bytes = await readFile(filePath);
      entries.push({
        name: path.basename(filePath),
        bytes: new Uint8Array(bytes),
        sourceFilePath: filePath,
        moveSourceFile: true
      });
    } catch (err) {
      const friendly = translateSystemError(err);
      readErrors.push({
        fileName: path.basename(filePath),
        message: friendly.message
      });
    }
  }

  const result = await importPdfEntries(entries);
  return {
    ...result,
    errors: [...readErrors, ...result.errors]
  };
}

function registerIpcHandlers(): void {
  ipcMain.handle('orders:list', () => {
    try {
      return store.load();
    } catch (err) {
      throw translateSystemError(err);
    }
  });

  ipcMain.handle('orders:importDialog', async () => {
    try {
      const win =
        mainWindow && !mainWindow.isDestroyed()
          ? mainWindow
          : BrowserWindow.getFocusedWindow();
      const dialogOpts: Electron.OpenDialogOptions = {
        title: 'Seleccionar órdenes de provisión (PDF)',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Documentos PDF', extensions: ['pdf'] }]
      };
      const selection = win
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);

      if (selection.canceled || selection.filePaths.length === 0) {
        return {
          imported: [],
          duplicates: [],
          warnings: [],
          errors: [],
          orders: store.load()
        } satisfies ImportResult;
      }

      return await importFromFilePaths(selection.filePaths);
    } catch (err) {
      throw translateSystemError(err);
    }
  });

  ipcMain.handle('orders:openArchiveFolder', async () => {
    try {
      const archiveDir = store.getArchiveRootDir();
      const errMessage = await shell.openPath(archiveDir);
      if (errMessage) {
        return { ok: false, error: errMessage };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: translateSystemError(err).message };
    }
  });

  ipcMain.handle('orders:importFiles', async (_event, filePaths: unknown) => {
    try {
      if (!Array.isArray(filePaths)) {
        throw new Error('Lista de archivos inválida.');
      }
      const validPaths = filePaths.filter((p): p is string => typeof p === 'string');
      return await importFromFilePaths(validPaths);
    } catch (err) {
      throw translateSystemError(err);
    }
  });

  ipcMain.handle('orders:importBuffers', async (_event, files: unknown) => {
    try {
      if (!Array.isArray(files)) {
        throw new Error('Lista de buffers PDF inválida.');
      }
      const valid = files.filter(
        (f): f is PdfBufferPayload =>
          Boolean(f) &&
          typeof f === 'object' &&
          typeof (f as PdfBufferPayload).name === 'string' &&
          (f as PdfBufferPayload).bytes instanceof Uint8Array
      );
      return await importPdfEntries(
        valid.map((f) => ({
          name: f.name,
          bytes: new Uint8Array(f.bytes)
        }))
      );
    } catch (err) {
      throw translateSystemError(err);
    }
  });

  ipcMain.handle('orders:createManual', (_event, input: ManualOrderInput) => {
    try {
      return store.createManualOrder(input);
    } catch (err) {
      throw translateSystemError(err);
    }
  });

  ipcMain.handle(
    'orders:updateOrder',
    (_event, orderId: unknown, input: UpdateOrderInput) => {
      try {
        return store.updateOrder(assertNonEmptyString(orderId, 'orderId'), input);
      } catch (err) {
        throw translateSystemError(err);
      }
    }
  );

  ipcMain.handle('orders:updateSupply', (_event, payload: UpdateSupplyPayload) => {
    try {
      if (!payload || typeof payload !== 'object') {
        throw new Error('Datos de insumo inválidos.');
      }
      assertNonEmptyString(payload.orderId, 'orderId');
      assertNonEmptyString(payload.itemId, 'itemId');
      return store.updateSupply(payload);
    } catch (err) {
      throw translateSystemError(err);
    }
  });

  ipcMain.handle(
    'orders:undoCompletion',
    (
      _event,
      orderId: unknown,
      itemId: unknown,
      previousItemState: SupplyItem
    ) => {
      try {
        return store.undoCompletion(
          assertNonEmptyString(orderId, 'orderId'),
          assertNonEmptyString(itemId, 'itemId'),
          previousItemState
        );
      } catch (err) {
        throw translateSystemError(err);
      }
    }
  );

  ipcMain.handle('orders:reopenOrder', (_event, orderId: unknown) => {
    try {
      return store.reopenOrder(assertNonEmptyString(orderId, 'orderId'));
    } catch (err) {
      throw translateSystemError(err);
    }
  });

  ipcMain.handle('orders:deleteOrder', (_event, orderId: unknown) => {
    try {
      return store.deleteOrder(assertNonEmptyString(orderId, 'orderId'));
    } catch (err) {
      throw translateSystemError(err);
    }
  });

  ipcMain.handle('orders:openPdf', async (_event, orderId: unknown) => {
    try {
      const pdfPath = store.getPdfAbsolutePath(
        assertNonEmptyString(orderId, 'orderId')
      );
      if (!pdfPath) {
        return {
          ok: false,
          error: 'No hay una copia del archivo PDF guardada para este pedido.'
        };
      }
      const errMessage = await shell.openPath(pdfPath);
      if (errMessage) {
        return { ok: false, error: errMessage };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: translateSystemError(err).message };
    }
  });

  ipcMain.handle('settings:getAutoStart', () => {
    try {
      return readAutoStartStatus();
    } catch (err) {
      throw translateSystemError(err);
    }
  });

  ipcMain.handle('settings:setAutoStart', (_event, enabled: unknown) => {
    try {
      if (typeof enabled !== 'boolean') {
        throw new Error('Parámetro inválido: enabled.');
      }
      return applyAutoStart(enabled);
    } catch (err) {
      throw translateSystemError(err);
    }
  });
}

async function createWindow(): Promise<BrowserWindow> {
  const iconPath = path.resolve(__dirname, '../build/icon.ico');
  const win = new BrowserWindow({
    width: 1220,
    height: 800,
    minWidth: 920,
    minHeight: 620,
    show: !isSmokeTest,
    title: 'Seguidor de Pedidos',
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (!devUrl) {
    Menu.setApplicationMenu(null);
  }

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    if (devUrl && navigationUrl.startsWith(devUrl)) {
      return;
    }
    event.preventDefault();
  });

  if (devUrl) {
    await win.loadURL(devUrl);
  } else {
    await win.loadFile(path.resolve(__dirname, '../dist/index.html'));
  }

  return win;
}

const hasSingleInstanceLock = isSmokeTest ? true : app.requestSingleInstanceLock();

if (!isSmokeTest && process.platform === 'win32') {
  app.setAppUserModelId('ar.gob.seguidor.pedidos');
}

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  if (!isSmokeTest) {
    app.on('second-instance', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore();
        }
        mainWindow.focus();
      }
    });
  }

  app.whenReady().then(async () => {
    try {
      const dataDir = isSmokeTest
        ? path.join(app.getPath('temp'), 'seguidor-pedidos-smoke-test')
        : path.join(app.getPath('userData'), 'data');

      store = new OrderStore(dataDir);
      settingsStore = new AppSettingsStore(dataDir);

      // Activa el inicio automático con Windows por defecto en la primera ejecución empaquetada
      if (app.isPackaged && !isSmokeTest && !settingsStore.isAutoStartInitialized()) {
        try {
          applyAutoStart(true);
        } catch (err) {
          console.error('No se pudo configurar el inicio automático inicial:', err);
        }
      }

      // Una falla en la purga inicial (p. ej. orders.json bloqueado) no debe impedir
      // abrir la ventana: la app reintenta al listar y en la purga periódica.
      try {
        store.purgeExpired();
      } catch (err) {
        console.error('Error en la purga inicial de pedidos vencidos:', err);
      }

      // Purga y reconciliación periódica cada 60 minutos mientras la app esté abierta
      const purgeInterval = setInterval(() => {
        try {
          const { orders, purgedCount, reconciledCount } = store.purgeExpired();
          if (
            (purgedCount > 0 || reconciledCount > 0) &&
            mainWindow &&
            !mainWindow.isDestroyed()
          ) {
            mainWindow.webContents.send('orders:changed', orders);
          }
        } catch (err) {
          console.error('Error en purga periódica:', err);
        }
      }, 60 * 60 * 1000);
      purgeInterval.unref();

      registerIpcHandlers();
      mainWindow = await createWindow();
    } catch (err) {
      // Sin ventana la app quedaría como proceso zombi reteniendo el single-instance lock
      console.error('Error al iniciar Seguidor de Pedidos:', err);
      if (isSmokeTest) {
        console.error('SMOKE_TEST_FAIL:', err);
      } else {
        const detail = err instanceof Error ? err.message : String(err);
        dialog.showErrorBox(
          'Error al iniciar Seguidor de Pedidos',
          `No se pudo iniciar la aplicación.\n\n${detail}`
        );
      }
      app.exit(1);
      return;
    }

    if (isSmokeTest) {
      try {
        if (smokeTestPdfPath) {
          const parsed = await parseOrderPdfFile(smokeTestPdfPath);
          if (!parsed.razonSocial || parsed.insumos.length === 0) {
            throw new Error('Smoke PDF parse returned incomplete order');
          }
          console.log('SMOKE_TEST_PDF_OK');
        }
        await new Promise((r) => setTimeout(r, 300));
        const mounted = await mainWindow.webContents.executeJavaScript(
          'Boolean(window.api && typeof window.api.setAutoStart === "function" && document.getElementById("root") && document.getElementById("root").children.length > 0)'
        );
        if (mounted) {
          console.log('SMOKE_TEST_OK');
          app.exit(0);
        } else {
          console.error('SMOKE_TEST_FAIL: renderer did not mount or window.api missing');
          app.exit(1);
        }
      } catch (err) {
        console.error('SMOKE_TEST_FAIL:', err);
        app.exit(1);
      }
      return;
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
          .then((w) => {
            mainWindow = w;
          })
          .catch((err) => {
            console.error('Error al recrear la ventana principal:', err);
          });
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
