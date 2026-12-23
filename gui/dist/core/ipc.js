// The only file that talks to the backend.

// Needs `withGlobalTauri` in tauri.conf.json. Do not remove that flag.
export const inTauri = typeof window !== "undefined" && !!window.__TAURI__;

// Demo data may answer only on a plain local http server. If the flag above is
// ever lost, the packaged app (tauri:// or http://tauri.localhost) then shows an
// error instead of a convincing screen full of invented files.
export const isDemo = !inTauri && typeof location !== "undefined" && location.protocol === "http:"
  && (location.hostname === "127.0.0.1" || location.hostname === "localhost");

let stubModule = null;
function stub() {
  if (!isDemo) return Promise.reject(new Error("CacheReaper could not reach its scanner. Please reinstall the app."));
  stubModule = stubModule || import("./stub.js");
  return stubModule;
}

/** Run a backend command. Rejects with the backend's message. */
export async function call(command, args) {
  if (inTauri) return window.__TAURI__.core.invoke(command, args);
  const { commands } = await stub();
  if (!Object.prototype.hasOwnProperty.call(commands, command)) throw new Error(`Unknown command: ${command}`);
  return commands[command](args || {});
}

/** Listen for a backend event. `fn` receives the payload. Resolves to an unlisten function. */
export async function listen(event, fn) {
  if (inTauri) return window.__TAURI__.event.listen(event, (message) => fn(message.payload));
  const { on } = await stub();
  return on(event, fn);
}

/** Plain text of whatever a rejected command gave us. */
export function errorText(error) {
  return String(error?.message || error || "Something went wrong").replace(/^Error:\s*/, "");
}
