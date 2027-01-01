export interface Route {
  path: string
  methods: string[]
  handle: (request: Request) => Promise<Response>
}

/** A per-session reviewer route pin, as accepted by the review-route route. */
export interface RoutePin {
  provider?: string
  model?: string
  reasoningEffort?: string
}

/** Read/write seam for the per-session reviewer route pin (see buildRoutes). */
export interface RouteControl {
  /** The pin for one session, or null when it reviews on the deployment default. */
  get: (sessionId: string) => RoutePin | null
  /** Set (or, with null, clear) the pin. `current` maps to the requesting session id when known. */
  set: (sessionId: string, pin: RoutePin | null) => void
}

/**
