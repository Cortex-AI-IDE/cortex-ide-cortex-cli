import { type CortexUser, loadSession } from "./auth-store";
import { getMe, NotSignedInError } from "./client";

/**
 * The hosted services (Telegram, web search and fetch, voice notes) run on
 * Cortex's servers or cost Cortex money per call, so, as in Desktop, they
 * need a signed-in account with an active plan. The check fails closed: no
 * session, a revoked one, or no plan all mean locked.
 */

export const PRICING_URL = "https://cortex-ide.app/pricing/";

/** Desktop's rule (cortex_api.py has_subscription): the flag, or a paid plan name. */
export function userHasSubscription(user: CortexUser | null | undefined): boolean {
  if (!user) return false;
  if (user.subscription_expired === true) return false;
  if (user.has_subscription === true) return true;
  const plan = String(user.plan ?? "")
    .trim()
    .toLowerCase();
  return plan === "pro" || plan === "pro_yearly" || plan === "starter";
}

export type Access = { ok: true } | { ok: false; reason: "signed-out" | "no-plan"; message: string };

/** "Telegram needs a Cortex account…" / "…an active Cortex plan…" */
export function lockedMessage(feature: string, reason: "signed-out" | "no-plan"): string {
  return reason === "signed-out"
    ? `${feature} needs a Cortex account with an active plan. Run \`cortex login\` (or /login), then subscribe at ${PRICING_URL}`
    : `${feature} needs an active Cortex plan ($10/month or $80/year). Subscribe at ${PRICING_URL}, then run /account to refresh.`;
}

// The plan rarely changes; ask the server again at most this often per process.
const RECHECK_MS = 10 * 60 * 1000;
let checkedAt = 0;
let checkedUser: CortexUser | null = null;

/** Forget the cached answer (after /login, /logout or /account). */
export function resetSubscriptionCache(): void {
  checkedAt = 0;
  checkedUser = null;
}

export async function checkAccess(feature: string, now = Date.now()): Promise<Access> {
  const session = loadSession();
  if (!session) return { ok: false, reason: "signed-out", message: lockedMessage(feature, "signed-out") };
  let user = checkedUser;
  if (!user || now - checkedAt > RECHECK_MS) {
    try {
      user = await getMe();
      checkedUser = user;
      checkedAt = now;
    } catch (err) {
      if (err instanceof NotSignedInError) {
        resetSubscriptionCache();
        return { ok: false, reason: "signed-out", message: lockedMessage(feature, "signed-out") };
      }
      // Server unreachable: go by the plan saved at the last successful check.
      user = session.user ?? null;
    }
  }
  if (!userHasSubscription(user)) return { ok: false, reason: "no-plan", message: lockedMessage(feature, "no-plan") };
  return { ok: true };
}
