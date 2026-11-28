import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  ElectronApi,
  ManualOrderInput,
  Order,
  PdfBufferPayload,
  SupplyItem,
  UpdateOrderInput,
  UpdateSupplyPayload
} from '../shared/types.ts';

const api: ElectronApi = {
  listOrders: () => ipcRenderer.invoke('orders:list'),
  importDialog: () => ipcRenderer.invoke('orders:importDialog'),
  openArchiveFolder: () => ipcRenderer.invoke('orders:openArchiveFolder'),
  importFiles: (filePaths: string[]) => ipcRenderer.invoke('orders:importFiles', filePaths),
  importBuffers: (files: PdfBufferPayload[]) =>
    ipcRenderer.invoke('orders:importBuffers', files),
  createManualOrder: (input: ManualOrderInput) =>
    ipcRenderer.invoke('orders:createManual', input),
  updateOrder: (orderId: string, input: UpdateOrderInput) =>
    ipcRenderer.invoke('orders:updateOrder', orderId, input),
  updateSupply: (payload: UpdateSupplyPayload) =>
    ipcRenderer.invoke('orders:updateSupply', payload),
  undoCompletion: (orderId: string, itemId: string, previousItemState: SupplyItem) =>
    ipcRenderer.invoke('orders:undoCompletion', orderId, itemId, previousItemState),
  reopenOrder: (orderId: string) => ipcRenderer.invoke('orders:reopenOrder', orderId),
  deleteOrder: (orderId: string) => ipcRenderer.invoke('orders:deleteOrder', orderId),
  openPdf: (orderId: string) => ipcRenderer.invoke('orders:openPdf', orderId),
  getAutoStart: () => ipcRenderer.invoke('settings:getAutoStart'),
  setAutoStart: (enabled: boolean) => ipcRenderer.invoke('settings:setAutoStart', enabled),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  onOrdersChanged: (callback: (orders: Order[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, orders: Order[]) => {
      callback(orders);
    };
    ipcRenderer.on('orders:changed', listener);
    return () => {
      ipcRenderer.removeListener('orders:changed', listener);
    };
  }
};

contextBridge.exposeInMainWorld('api', api);
