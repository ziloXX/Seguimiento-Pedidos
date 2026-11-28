/// <reference types="vite/client" />
import type { ElectronApi } from '../shared/types.ts';

declare global {
  interface Window {
    api: ElectronApi;
  }
}
