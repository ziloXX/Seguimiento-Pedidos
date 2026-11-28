import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'node:fs';
import path from 'node:path';

interface AppSettingsData {
  autoStartInitialized?: boolean;
}

export class AppSettingsStore {
  private readonly dataDir: string;
  private readonly settingsPath: string;
  private readonly tmpPath: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.settingsPath = path.join(dataDir, 'settings.json');
    this.tmpPath = path.join(dataDir, 'settings.json.tmp');
  }

  private read(): AppSettingsData {
    if (!existsSync(this.settingsPath)) {
      return {};
    }
    try {
      const raw = readFileSync(this.settingsPath, 'utf-8');
      const parsed = JSON.parse(raw) as AppSettingsData;
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // Si settings.json está corrupto, devolvemos defaults seguros
    }
    return {};
  }

  private write(next: AppSettingsData): void {
    mkdirSync(this.dataDir, { recursive: true });
    writeFileSync(this.tmpPath, JSON.stringify(next, null, 2), 'utf-8');
    renameSync(this.tmpPath, this.settingsPath);
  }

  isAutoStartInitialized(): boolean {
    return Boolean(this.read().autoStartInitialized);
  }

  markAutoStartInitialized(): void {
    const current = this.read();
    if (current.autoStartInitialized) return;
    this.write({
      ...current,
      autoStartInitialized: true
    });
  }
}
