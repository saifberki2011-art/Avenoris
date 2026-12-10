/* Hydrates an owner-entered provider key from the encrypted D1 secret table.
   The provider registry and all call sites stay key-name agnostic; this module
   is the only place that maps the owner key row to the provider environment. */

import { PlatformStore } from "./platform-store.js";
import { openJson } from "./crypto.js";

const OWNER_KEY_NAME = "ANTHROPIC_API_KEY";
let cache = { key: null, at: 0 };

/* A freshly saved or deleted key must be visible on the next request handled by
   this isolate, not only after the short cache window. Another isolate can keep
   the old key for up to three seconds; that limit is documented, not hidden. */
export function resetOwnerSecretCache() {
  cache = { key: null, at: 0 };
}

export async function hydrateOwnerSecrets(env) {
  if (!env?.DB || env[OWNER_KEY_NAME]) return env;
  const now = Date.now();
  if (now - cache.at < 3000) {
    if (cache.key) env[OWNER_KEY_NAME] = cache.key;
    return env;
  }
  const row = await new PlatformStore(env.DB)
    .getOwnerSecret("anthropic_api_key")
    .catch(() => null);
  let key = null;
  if (row?.secret_enc) {
    try {
      const opened = await openJson(env, row.secret_enc);
      key =
        typeof opened?.apiKey === "string" && opened.apiKey.trim()
          ? opened.apiKey.trim()
          : null;
    } catch {
      key = null;
    }
  }
  cache = { key, at: key ? now : 0 };
  if (key) env[OWNER_KEY_NAME] = key;
  return env;
}
