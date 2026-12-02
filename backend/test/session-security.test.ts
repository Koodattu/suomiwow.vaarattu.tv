import assert from "node:assert/strict";
import test from "node:test";
import { requireWriteOrigin, sessionSecret } from "../src/middleware/session-security";
import { encryptToken, decryptToken, checkTokenEncryptionKey } from "../src/utils/token-encryption";
import User from "../src/models/User";

test("production browser writes require the exact site origin", t => {
  const old = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  t.after(() => { if (old === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = old; });
  function status(method: string, origin?: string, cookie?: string) {
    let code = 200;
    requireWriteOrigin({ method, headers: { origin, cookie } } as any, { sendStatus: (value: number) => { code = value; } } as any, () => {});
    return code;
  }
  assert.equal(status("POST", "https://suomiwow.vaarattu.tv", "sid=test"), 200);
  assert.equal(status("POST", "https://other.invalid", "sid=test"), 403);
  assert.equal(status("DELETE", undefined, "sid=test"), 403);
  assert.equal(status("GET", undefined, "sid=test"), 200);
  assert.equal(status("POST"), 200); // Independently authenticated provider.
  const key = process.env.SESSION_SECRET;
  delete process.env.SESSION_SECRET;
  try { assert.throws(sessionSecret, /SESSION_SECRET/); }
  finally { if (key !== undefined) process.env.SESSION_SECRET = key; }
});

test("stored tokens are randomized, authenticated, and compatible with existing rows", t => {
  const previous = process.env.OAUTH_TOKEN_KEY;
  t.after(() => { if (previous === undefined) delete process.env.OAUTH_TOKEN_KEY; else process.env.OAUTH_TOKEN_KEY = previous; });
  process.env.OAUTH_TOKEN_KEY = "11".repeat(32);
  const one = encryptToken("test-token");
  assert.notEqual(one, encryptToken("test-token"));
  assert.equal(encryptToken(one), one);
  assert.equal(decryptToken("legacy-token"), "legacy-token");
  assert.equal(decryptToken(one), "test-token");
  const user = new User({ discord: { accessToken: "test-token" } });
  assert.equal(user.discord.accessToken, "test-token");
  assert.notEqual(user.toObject().discord.accessToken, "test-token");
  process.env.OAUTH_TOKEN_KEY = "22".repeat(32);
  assert.throws(() => decryptToken(one));
  process.env.OAUTH_TOKEN_KEY = "short";
  assert.throws(checkTokenEncryptionKey);
});
