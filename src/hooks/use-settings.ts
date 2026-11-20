import { useSyncExternalStore } from "react";
import {
  getSettingsSnapshot,
  subscribeSettings,
  type AppSettings,
} from "@/lib/db";

export function useSettings(): AppSettings {
  return useSyncExternalStore(
    subscribeSettings,
    getSettingsSnapshot,
    getSettingsSnapshot,
  );
}
