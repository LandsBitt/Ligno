/* ============================================================
   Observable settings store.
   Framework-agnostic on purpose: React subscribes via useSettings()
   (useSyncExternalStore), and the imperative ReaderEngine reads the
   same snapshot directly — so typography stays in one source of truth.
   ============================================================ */

import { library } from '../lib/storage/providers';
import { DEFAULT_SETTINGS, applyTheme } from '../lib/constants';
import type { Settings } from '../types';

type Listener = () => void;

class SettingsStore {
  private state: Settings = { ...DEFAULT_SETTINGS };
  private listeners = new Set<Listener>();
  private saveTimer: number | undefined;
  private loaded = false;

  get(): Settings { return this.state; }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  async load(): Promise<void> {
    const saved = await library.getKV<Partial<Settings> | null>('settings', null);
    if (saved) this.state = { ...DEFAULT_SETTINGS, ...saved };
    this.loaded = true;
    applyTheme(this.state.theme);
    this.emit();
  }

  update(patch: Partial<Settings>): void {
    this.state = { ...this.state, ...patch };
    if (patch.theme) applyTheme(patch.theme);
    this.emit();
    if (this.loaded) {
      clearTimeout(this.saveTimer);
      this.saveTimer = window.setTimeout(() => library.setKV('settings', this.state), 250);
    }
  }

  private emit(): void { this.listeners.forEach((fn) => fn()); }
}

export const settingsStore = new SettingsStore();
