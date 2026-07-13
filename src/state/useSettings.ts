import { useSyncExternalStore } from 'react';
import { settingsStore } from './settingsStore';
import type { Settings } from '../types';

/** Subscribe a component to the settings store. */
export function useSettings(): Settings {
  return useSyncExternalStore(settingsStore.subscribe, () => settingsStore.get());
}

export const updateSettings = (patch: Partial<Settings>): void => settingsStore.update(patch);
