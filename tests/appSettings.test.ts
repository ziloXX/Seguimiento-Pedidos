import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppSettingsStore } from '../electron/appSettings.ts';

describe('AppSettingsStore', () => {
  let tempDir: string;
  let store: AppSettingsStore;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'seguidor-settings-test-'));
    store = new AppSettingsStore(tempDir);
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('arranca con autoStartInitialized en false y persiste al marcarlo', () => {
    expect(store.isAutoStartInitialized()).toBe(false);

    store.markAutoStartInitialized();
    expect(store.isAutoStartInitialized()).toBe(true);

    const reloaded = new AppSettingsStore(tempDir);
    expect(reloaded.isAutoStartInitialized()).toBe(true);

    const raw = JSON.parse(readFileSync(path.join(tempDir, 'settings.json'), 'utf-8'));
    expect(raw.autoStartInitialized).toBe(true);
  });

  it('tolera settings.json corrupto devolviendo false sin romper', () => {
    writeFileSync(path.join(tempDir, 'settings.json'), '{ roto', 'utf-8');
    expect(store.isAutoStartInitialized()).toBe(false);

    store.markAutoStartInitialized();
    expect(store.isAutoStartInitialized()).toBe(true);
  });
});
