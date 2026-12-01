import { getProviderDirectory } from "./catalog";
import { dynamicKeyEnvName, getDynamicProviders } from "./dynamic";
import { PROVIDER_IDS, PROVIDER_REGISTRY, type ProviderId } from "./registry";

/** One provider in the "Add API key" dialog. */
export interface KeyProviderRow {
  /** Unique row key: the provider id, or `dp:<slug>` for a server provider. */
  key: string;
  provider: ProviderId;
  /** Set for a server-defined provider (provider "dynamic"). */
  slug?: string;
  name: string;
  description: string;
  keyHint: string;
  signupUrl: string;
  envName: string;
}

function builtinRow(provider: ProviderId, extra: Partial<KeyProviderRow> = {}): KeyProviderRow {
  const def = PROVIDER_REGISTRY[provider];
  return {
    key: provider,
    provider,
    name: def.label,
    description: "",
    keyHint: "",
    signupUrl: "",
    envName: def.apiKeyEnv,
    ...extra,
  };
}

/**
 * The providers the key dialog offers, built the way Cortex Desktop builds
 * its Provider API Keys list (memory_manager.listProviders): the server's
 * BYOK directory in its order, then the server-published providers. With no
 * catalog at all (first run offline) the registry's order stands in, so the
 * dialog is never empty. Custom endpoints and xAI are configured through
 * their env vars instead: a custom endpoint needs a URL, not only a key.
 */
export function getKeyProviders(): KeyProviderRow[] {
  const directory = getProviderDirectory();
  const rows: KeyProviderRow[] =
    directory.length > 0
      ? directory.map((p) =>
          builtinRow(p.provider, {
            name: p.name,
            description: p.description,
            keyHint: p.keyHint,
            signupUrl: p.signupUrl,
          }),
        )
      : PROVIDER_IDS.filter((id) => id !== "custom" && id !== "xai").map((id) => builtinRow(id));

  for (const spec of getDynamicProviders()) {
    const key = `dp:${spec.slug}`;
    if (rows.some((r) => r.key === key)) continue;
    rows.push({
      key,
      provider: "dynamic",
      slug: spec.slug,
      name: spec.name,
      description: spec.description,
      keyHint: spec.keyPrefixHint,
      signupUrl: spec.signupUrl,
      envName: dynamicKeyEnvName(spec.slug),
    });
  }
  return rows;
}

/**
 * The rows for a dialog opened for `provider` (and `slug`), and which row to
 * select. A provider the list does not offer (e.g. the active one is xAI) is
 * added as an extra row first, so asking for its key still works.
 */
export function keyProvidersFor(
  rows: KeyProviderRow[],
  provider: ProviderId,
  slug?: string | null,
): { rows: KeyProviderRow[]; index: number } {
  const wanted = provider === "dynamic" && slug ? `dp:${slug}` : provider;
  const index = rows.findIndex((r) => r.key === wanted);
  if (index >= 0) return { rows, index };
  // A server provider that is not loaded yet, or "dynamic" with no slug, falls
  // back to the first row instead of an unusable one.
  if (provider === "dynamic") return { rows, index: 0 };
  return { rows: [builtinRow(provider), ...rows], index: 0 };
}
