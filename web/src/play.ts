// Google Play Developer API client for a Cloudflare Worker (WebCrypto + fetch,
// no Node). Used only for India in-app purchases (see playBilling.ts).
//
// Everything here is inert unless PLAY_BILLING = "on" and the service account is
// set. Secrets (PLAY_SERVICE_ACCOUNT_JSON) come from the environment, never git.
// A rewrite of PrepVault's Node client (api/src/lib/billing/play.ts).

const API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
export const DEFAULT_PACKAGE = "com.threepandalabs.sitevault";

export type PlayEnv = {
  /** "on" enables the whole Play path. Anything else: routes 404, cron skips. */
  PLAY_BILLING?: string;
  /** Secret: the service-account key file, as JSON or base64 of it. */
  PLAY_SERVICE_ACCOUNT_JSON?: string;
  /** Android package name; defaults to com.threepandalabs.sitevault. */
  PLAY_PACKAGE_NAME?: string;
};

/** purchases.products.get, the fields we use. purchaseState: 0 purchased, 1 canceled, 2 pending. */
export type PlayPurchase = {
  purchaseState?: number;
  consumptionState?: number;
  acknowledgementState?: number;
  /** Only set outside the normal flow: 0 test, 1 promo code, 2 rewarded. */
  purchaseType?: number;
  orderId?: string;
  regionCode?: string;
};
export type VoidedPurchase = { purchaseToken: string; orderId?: string; voidedTimeMillis?: string };

export interface PlayClient {
  /** null = Google does not know this token for this product. */
  get(productId: string, token: string): Promise<PlayPurchase | null>;
  acknowledge(productId: string, token: string): Promise<void>;
  consume(productId: string, token: string): Promise<void>;
  voided(sinceMs: number): Promise<VoidedPurchase[]>;
}

export class PlayError extends Error {
  constructor(
    public code: "play_auth_failed" | "play_api_error" | "not_configured",
    message: string = code,
  ) {
    super(message);
  }
}

export const playEnabled = (env: PlayEnv) => env.PLAY_BILLING === "on";

export type ServiceAccount = { client_email: string; private_key: string; private_key_id?: string };

/** PLAY_SERVICE_ACCOUNT_JSON holds the key file as JSON, or base64 of it. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith("{") ? raw : atob(raw.trim());
    const j = JSON.parse(text) as ServiceAccount;
    return j.client_email && j.private_key ? j : null;
  } catch {
    return null;
  }
}

export const playConfigured = (env: PlayEnv) => playEnabled(env) && parseServiceAccount(env.PLAY_SERVICE_ACCOUNT_JSON) !== null;

const b64url = (data: ArrayBuffer | string): string => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

async function importKey(pem: string): Promise<CryptoKey> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\\n/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

/** The signed JWT Google exchanges for an access token (RS256). Exported for tests. */
export async function signAssertion(sa: ServiceAccount, nowSec: number): Promise<string> {
  const header = { alg: "RS256", typ: "JWT", ...(sa.private_key_id ? { kid: sa.private_key_id } : {}) };
  const claims = { iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await importKey(sa.private_key), new TextEncoder().encode(input));
  return `${input}.${b64url(sig)}`;
}

type Cached = { token: string; until: number; email: string };
let cached: Cached | null = null;
/** Tests only. */
export const resetPlayTokenCache = () => {
  cached = null;
};

export function createPlayClient(env: PlayEnv, fetchImpl: typeof fetch = fetch): PlayClient {
  const pkg = env.PLAY_PACKAGE_NAME || DEFAULT_PACKAGE;

  async function accessToken(): Promise<string> {
    const sa = parseServiceAccount(env.PLAY_SERVICE_ACCOUNT_JSON);
    if (!sa) throw new PlayError("not_configured");
    if (cached && cached.email === sa.client_email && cached.until > Date.now()) return cached.token;
    const assertion = await signAssertion(sa, Math.floor(Date.now() / 1000));
    const r = await fetchImpl(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new PlayError("play_auth_failed", `play_auth_${r.status}`);
    const j = (await r.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new PlayError("play_auth_failed");
    cached = { token: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 120) * 1000, email: sa.client_email };
    return j.access_token;
  }

  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    return fetchImpl(`${API}/${pkg}${path}`, {
      method,
      headers: { authorization: `Bearer ${await accessToken()}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
  }
  const ok = (r: Response): Response => {
    if (!r.ok) throw new PlayError("play_api_error", `play_api_${r.status}`);
    return r;
  };
  const tokenPath = (productId: string, token: string) => `/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`;

  return {
    async get(productId, token) {
      const r = await call("GET", tokenPath(productId, token));
      if (r.status === 400 || r.status === 404 || r.status === 410) return null; // not a real token for this product
      return (await ok(r).json()) as PlayPurchase;
    },
    async acknowledge(productId, token) {
      ok(await call("POST", `${tokenPath(productId, token)}:acknowledge`, {}));
    },
    async consume(productId, token) {
      ok(await call("POST", `${tokenPath(productId, token)}:consume`));
    },
    async voided(sinceMs) {
      const out: VoidedPurchase[] = [];
      let page: string | undefined;
      let guard = 0;
      do {
        const q = new URLSearchParams(page ? { token: page } : { startTime: String(sinceMs) });
        const j = (await ok(await call("GET", `/purchases/voidedpurchases?${q}`)).json()) as {
          voidedPurchases?: VoidedPurchase[];
          tokenPagination?: { nextPageToken?: string };
        };
        out.push(...(j.voidedPurchases ?? []));
        page = j.tokenPagination?.nextPageToken;
      } while (page && ++guard < 5);
      return out;
    },
  };
}
