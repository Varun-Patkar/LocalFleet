// API base URL: same-origin in production (harness serves the bundle),
// loopback harness during Vite dev where a proxy forwards these routes.
export const API_BASE = import.meta.env.DEV ? "http://127.0.0.1:8799" : "";
