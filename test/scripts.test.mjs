import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { address, authorizeUrl, checkIdToken } from "../scripts/connect-chatgpt.mjs";
import { options, setupCode } from "../scripts/setup.mjs";

test("the setup code matches the one the Worker makes", () => assert.equal(setupCode("test-secret-that-is-long-enough-0001"), "y4_QiFnFoTiRptEJlW-u"));
test("options", () => { assert.deepEqual(options(["--name", "my-lamp", "--dry-run"]), { name: "my-lamp", dry: true, open: true }); });
test("asks OpenAI for exactly the documented things", () => {
  const u = new URL(authorizeUrl({ host: "urn:uuid:1", redirect: "http://127.0.0.1:1455/auth/callback", state: "s", nonce: "n", challenge: createHash("sha256").update("v").digest("base64url") }));
  assert.equal(u.origin + u.pathname, "https://auth.openai.com/api/accounts/authorize"); assert.equal(u.searchParams.get("client_id"), "dynamic_agent_client"); assert.match(u.searchParams.get("scope"), /chatgpt\.tokens\.use\.direct/); assert.equal(u.searchParams.get("redirect_uri"), "http://127.0.0.1:1455/auth/callback");
});
test("only a genuine ID token passes", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }), jwks = { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k" }] }, j = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const make = (c) => { const b = `${j({ alg: "RS256", kid: "k" })}.${j({ iss: "https://auth.openai.com", aud: "oaiapp_1", exp: Date.now() / 1000 + 60, nonce: "n", sub: "u", ...c })}`; return `${b}.${sign("sha256", Buffer.from(b), privateKey).toString("base64url")}`; };
  const ask = { client: "oaiapp_1", nonce: "n" }; assert.equal(checkIdToken(make({}), jwks, ask).sub, "u");
  for (const c of [{ aud: "other" }, { nonce: "x" }, { iss: "https://evil.example" }, { exp: 1 }]) assert.throws(() => checkIdToken(make(c), jwks, ask)); const t = make({}); assert.throws(() => checkIdToken(`${t.slice(0, -6)}AAAAAA`, jwks, ask));
});
test("the sign-in only goes to an https address", () => { assert.equal(address("https://a.workers.dev/x"), "https://a.workers.dev"); assert.throws(() => address("http://a.workers.dev")); });
