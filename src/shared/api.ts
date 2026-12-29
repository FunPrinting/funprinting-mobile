/** A signed-in JSON API call (each app passes its own client; see src/partner/lib/partnerClient.ts). */
export type ApiCall = <T = any>(path: string, init?: { method?: string; body?: unknown; timeoutMs?: number }) => Promise<{ ok: boolean; status: number; data: T }>;
