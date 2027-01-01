/**
 * `/api/dsh-vibe-guard` JSON routes — the only way the client half can read the
 * host's state. A client plugin cannot read a host service: the client runs in the
 * browser against the module table, and the host/client boundary is the /api channel
 * (same shape as dsh-projects).
 *
 * Routes are read-only except revoke, which is a user action: the agent can never
 * add a grant, and the deny tier is never upgradable.
 *
 * @module dsh-vibe-guard/routes
 */

import type { VibeGuard } from '../guard/index.ts'
import type { Tier } from '../tier.ts'
import type { Route, RouteControl } from './route-types.ts'
import { stateRoute } from './state-route.ts'
import { decisionsRoute } from './decisions-route.ts'
import { reviewerResetRoute, reviewerStatusRoute } from './reviewer-routes.ts'
import { explainRoute } from './explain-route.ts'
import { acceptSuggestionRoute, suggestionsRoute } from './suggestions-routes.ts'
import { revokeRoute } from './revoke-route.ts'
import { tierRoute } from './tier-route.ts'
import { reviewRoutePinRoute } from './review-route-pin-route.ts'
import { rulesheetRoute } from './rulesheet-route.ts'

/**
 * @param guard - the policy core.
 * @param applyTier - moves the TWO REAL KNOBS for a session
 *   (`setSandboxMode` + `setApprovalPolicy`). Without it the route would only
 *   change plugin state, which is exactly the bug this fixes: a tier pick in the
 *   picker must change what the session actually does, not just what the tab shows.
 * @param routeControl - optional. The per-session reviewer route pin: GET reads
 *   it, POST sets it (empty body clears). Overrides the deployment's
 *   `autoReview.provider`/`model` for ONE session. Without it the route reports
 *   `pinned: null` and a POST is a no-op.
 */
export function buildRoutes(
  guard: VibeGuard,
  applyTier: (sessionId: string, tier: Tier) => void = () => {},
  routeControl?: RouteControl,
): Route[] {
  return [
    stateRoute(guard),
    decisionsRoute(guard),
    reviewerStatusRoute(guard),
    reviewerResetRoute(guard),
    explainRoute(guard),
    suggestionsRoute(guard),
    acceptSuggestionRoute(guard),
    revokeRoute(guard),
    tierRoute(guard, applyTier),
    reviewRoutePinRoute(guard, routeControl),
    rulesheetRoute(guard),
  ]
}
