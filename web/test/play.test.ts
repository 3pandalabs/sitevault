// Worker Play client: service-account JWT (RS256 via WebCrypto) and the three API calls, with fetch mocked.
import { beforeAll, describe, expect, it } from "vitest";
import { createPlayClient, parseServiceAccount, playConfigured, resetPlayTokenCache, signAssertion } from "../src/play.js";

let pem = "";
let publicKey: CryptoKey;
let saJson = "";

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  publicKey = pair.publicKey;
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
  saJson = JSON.stringify({ client_email: "svc@proj.iam.gserviceaccount.com", private_key: pem, private_key_id: "kid1" });
});

const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

describe("parseServiceAccount / playConfigured", () => {
  it("reads JSON and base64 of it, rejects junk", () => {
    expect(parseServiceAccount(saJson)?.client_email).toBe("svc@proj.iam.gserviceaccount.com");
    expect(parseServiceAccount(btoa(saJson))?.client_email).toBe("svc@proj.iam.gserviceaccount.com");
    expect(parseServiceAccount("nope")).toBeNull();
    expect(parseServiceAccount(undefined)).toBeNull();
    expect(parseServiceAccount('{"client_email":"x"}')).toBeNull();
  });
  it("is configured only with PLAY_BILLING on and a key", () => {
    expect(playConfigured({ PLAY_SERVICE_ACCOUNT_JSON: saJson })).toBe(false);
    expect(playConfigured({ PLAY_BILLING: "on" })).toBe(false);
    expect(playConfigured({ PLAY_BILLING: "on", PLAY_SERVICE_ACCOUNT_JSON: saJson })).toBe(true);
  });
});

describe("signAssertion", () => {
  it("makes a JWT the matching public key verifies", async () => {
    const jwt = await signAssertion(parseServiceAccount(saJson)!, 1_000_000);
    const [h, c, s] = jwt.split(".") as [string, string, string];
    expect(JSON.parse(new TextDecoder().decode(fromB64url(h)))).toEqual({ alg: "RS256", typ: "JWT", kid: "kid1" });
    expect(JSON.parse(new TextDecoder().decode(fromB64url(c)))).toEqual({
      iss: "svc@proj.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: "https://oauth2.googleapis.com/token",
      iat: 1_000_000,
      exp: 1_003_600,
    });
    expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, fromB64url(s), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  });
});

function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  }) as typeof fetch;
  return { f, calls };
}
const tokenOk = () => Response.json({ access_token: "ya29.test", expires_in: 3600 });

describe("createPlayClient", () => {
  const mk = () => ({ PLAY_BILLING: "on", PLAY_SERVICE_ACCOUNT_JSON: saJson });

  it("exchanges the JWT once, caches the token, and calls products.get", async () => {
    resetPlayTokenCache();
    const { f, calls } = fakeFetch((url) => (url.includes("oauth2") ? tokenOk() : Response.json({ purchaseState: 0, regionCode: "IN", orderId: "GPA.1" })));
    const c = createPlayClient(mk(), f);
    expect((await c.get("sv_in_basic_1y", "tok/1"))?.regionCode).toBe("IN");
    await c.get("sv_in_basic_1y", "tok/1");
    expect(calls.filter((x) => x.url.includes("oauth2")).length).toBe(1);
    const api = calls.find((x) => x.url.includes("androidpublisher"))!;
    expect(api.url).toBe("https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.threepandalabs.sitevault/purchases/products/sv_in_basic_1y/tokens/tok%2F1");
    expect((api.init.headers as Record<string, string>).authorization).toBe("Bearer ya29.test");
    const body = String(calls[0]!.init.body);
    expect(body).toContain("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer");
  });

  it("returns null for a token Google does not know", async () => {
    resetPlayTokenCache();
    const { f } = fakeFetch((url) => (url.includes("oauth2") ? tokenOk() : new Response("{}", { status: 404 })));
    expect(await createPlayClient(mk(), f).get("sv_in_pro_1y", "bad")).toBeNull();
  });

  it("throws on other API errors and on auth failure", async () => {
    resetPlayTokenCache();
    const a = fakeFetch((url) => (url.includes("oauth2") ? tokenOk() : new Response("x", { status: 500 })));
    await expect(createPlayClient(mk(), a.f).get("sv_in_pro_1y", "t")).rejects.toThrow("play_api_500");
    resetPlayTokenCache();
    const b = fakeFetch(() => new Response("x", { status: 401 }));
    await expect(createPlayClient(mk(), b.f).get("sv_in_pro_1y", "t")).rejects.toThrow("play_auth_401");
  });

  it("acknowledges and consumes with POST", async () => {
    resetPlayTokenCache();
    const { f, calls } = fakeFetch((url) => (url.includes("oauth2") ? tokenOk() : new Response(null, { status: 200 })));
    const c = createPlayClient(mk(), f);
    await c.acknowledge("sv_in_basic_1y", "t1");
    await c.consume("sv_in_basic_1y", "t1");
    const api = calls.filter((x) => x.url.includes("androidpublisher"));
    expect(api.map((x) => `${x.init.method} ${x.url.split("/tokens/")[1]}`)).toEqual(["POST t1:acknowledge", "POST t1:consume"]);
  });

  it("lists voided purchases across pages", async () => {
    resetPlayTokenCache();
    const { f, calls } = fakeFetch((url) => {
      if (url.includes("oauth2")) return tokenOk();
      return url.includes("token=p2")
        ? Response.json({ voidedPurchases: [{ purchaseToken: "b" }] })
        : Response.json({ voidedPurchases: [{ purchaseToken: "a" }], tokenPagination: { nextPageToken: "p2" } });
    });
    const out = await createPlayClient(mk(), f).voided(12345);
    expect(out.map((v) => v.purchaseToken)).toEqual(["a", "b"]);
    expect(calls.find((x) => x.url.includes("startTime=12345"))).toBeTruthy();
  });
});
