// Saved settings. store.state.config is always the newest copy we were given.
import { call } from "./ipc.js";
import { store } from "./store.js";

export async function refreshConfig() {
  const config = await call("config_get");
  store.set({ config }, "config");
  return config;
}

/** Run a command that changes settings, then reload them. Returns the command's result. */
export async function changeConfig(command, args) {
  const result = await call(command, args);
  await refreshConfig();
  return result;
}

export const config = {
  refresh: refreshConfig,
  change: changeConfig,
  get: () => store.state.config || {},
  profiles: () => store.state.config?.profiles || [],
  referenceRoots: () => store.state.config?.reference_roots || [],
};
