import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../server/app.js";
import { assetFields, defaults } from "../src/branding/identity.js";

test("optional Discord sign-in preserves password access, account boundaries and registration policy", async () => {
  const directory = await mkdtemp(join(tmpdir(), "m44-discord-"));
  const setupToken = randomBytes(32).toString("hex");
  const admin = { email: "admin@example.test", password: "test administrator password" };
  const local = { email: "local@example.test", password: "test local member password" };
  const clientId = "141717950001234567";
  const profiles = {
    fresh: { id: "141717950001234568", email: "discord@example.test", verified: true, global_name: "Discord Member" },
    existing: { id: "141717950001234569", email: local.email, verified: true },
    unverified: { id: "141717950001234570", email: "unverified@example.test", verified: false },
    closed: { id: "141717950001234571", email: "closed@example.test", verified: true },
  };
  const challenges = new Map();
  let tokenExchanges = 0;
  const service = createApp({ directory, setupToken, basePath: "/host", secureCookies: true,
    discordFetch: async (url, options) => {
      if (url.endsWith("/oauth2/token")) {
        tokenExchanges++;
        const code = options.body.get("code");
        assert.equal(options.body.get("client_id"),clientId);
        assert.equal(options.body.get("redirect_uri"),callbackUrl);
        assert.equal(createHash("sha256").update(options.body.get("code_verifier")).digest("base64url"),challenges.get(code));
        assert.equal(options.body.has("client_secret"),false);
        assert.ok(profiles[code]);
        return Response.json({ access_token: code, token_type: "Bearer" });
      }
      assert.equal(url,"https://discord.com/api/v10/users/@me");
      return Response.json(profiles[options.headers.Authorization.slice(7)]);
    } });
  const server = service.app.listen(0, "127.0.0.1");
  await once(server,"listening");
  const base = `http://127.0.0.1:${server.address().port}/host`;
  const appUrl = base.replace("http:", "https:");
  const callbackUrl = appUrl + "/auth/discord/callback";
  const cookies = (res) => res.headers.getSetCookie().filter((value) => !value.includes("Expires=Thu, 01 Jan 1970"))
    .map((value) => value.split(";", 1)[0]).join("; ");
  const send = (path, { method = "GET", body, cookie, headers = {} } = {}) => fetch(base + path, {
    method, redirect: "manual",
    headers: { "X-ImageHost-Request": "1", ...(cookie && { Cookie: cookie }),
      ...(body && !(body instanceof FormData) && { "Content-Type": "application/json" }), ...headers },
    body: body instanceof FormData ? body : body && JSON.stringify(body),
  });
  const write = (path, body, cookie, method = "POST") => send(path, { method, body, cookie });

  async function attempt(code, session, linking = false) {
    const start = linking ? await write("/api/account/discord", { password: local.password }, session) :
      await send("/auth/discord/start");
    assert.equal(start.status,linking ? 200 : 303);
    const destination = new URL(linking ? (await start.json()).url : start.headers.get("location"));
    assert.equal(destination.origin,"https://discord.com");
    assert.equal(destination.searchParams.get("code_challenge_method"),"S256");
    assert.equal(destination.searchParams.get("scope"),linking ? "identify" : "identify email");
    challenges.set(code,destination.searchParams.get("code_challenge"));
    for (const attribute of ["Secure","HttpOnly","SameSite=Lax"]) {
      assert.ok(start.headers.getSetCookie()[0].split("; ").includes(attribute));
    }
    const params = new URLSearchParams({ state:destination.searchParams.get("state"),code,iss:"https://discord.com" });
    return { url:"/auth/discord/callback?" + params, cookie:[session,cookies(start)].filter(Boolean).join("; ") };
  }
  const complete = ({url,cookie}) => send(url,{cookie});

  try {
    const form = new FormData();
    form.set("settings", JSON.stringify({ admin, limits:{ uploadLimit:5, storageLimit:50 },
      branding:{ ...Object.fromEntries(Object.entries(defaults).filter(([key]) => !assetFields.includes(key))), appUrl } }));
    assert.equal((await send("/api/setup",{method:"POST",body:form,headers:{"X-Setup-Token":setupToken}})).status,201);
    assert.deepEqual(await (await send("/api/auth/discord")).json(),{enabled:false});
    assert.match((await send("/auth/discord/start")).headers.get("location"),/unavailable$/);
    assert.equal((await write("/api/admin/discord",{enabled:true,clientId},null,"PUT")).status,401);
    const passwordLogin = await write("/api/session",admin);
    assert.equal(passwordLogin.status,200);
    const adminCookie = cookies(passwordLogin);
    const initialOptions = await (await send("/api/admin/site",{cookie:adminCookie})).json();
    assert.equal((await write("/api/admin/site",{...initialOptions,registration:true},adminCookie,"PUT")).status,200);
    const localRegistration = await write("/api/register",local);
    assert.equal(localRegistration.status,201);
    const memberCookie = cookies(localRegistration);
    assert.equal((await write("/api/admin/discord",{enabled:true,clientId},memberCookie,"PUT")).status,403);
    assert.equal((await write("/api/admin/discord",{enabled:true,clientId},adminCookie,"PUT")).status,200);
    assert.deepEqual(await (await send("/api/auth/discord")).json(),{enabled:true});
    assert.deepEqual(await (await fetch(base.replace("127.0.0.1","localhost")+"/api/auth/discord")).json(),{enabled:false});

    const pending = await attempt("fresh");
    assert.match((await send(pending.url)).headers.get("location"),/expired$/);
    assert.equal(tokenExchanges,0);
    const registration = await complete(pending);
    assert.equal(registration.headers.get("location"),"/host/dashboard");
    const member = (await (await send("/api/session",{cookie:cookies(registration)})).json()).user;
    assert.equal(member.email,profiles.fresh.email);
    assert.equal(member.role,"member");
    assert.match((await complete(pending)).headers.get("location"),/expired$/);
    assert.equal(tokenExchanges,1);
    const repeat = await complete(await attempt("fresh"));
    assert.equal((await (await send("/api/session",{cookie:cookies(repeat)})).json()).user.id,member.id);

    assert.match((await complete(await attempt("existing"))).headers.get("location"),/existing$/);
    assert.match((await complete(await attempt("unverified"))).headers.get("location"),/email$/);
    assert.equal((await write("/api/account/discord",{password:"incorrect password"},memberCookie)).status,401);
    const linking = await attempt("existing",memberCookie,true);
    assert.equal((await complete(linking)).headers.get("location"),"/host/account?discord=connected");
    assert.match((await complete(await attempt("existing"))).headers.get("location"),/dashboard$/);
    assert.equal((await write("/api/account/discord",{password:local.password},memberCookie,"DELETE")).status,204);
    assert.match((await complete(await attempt("existing"))).headers.get("location"),/existing$/);

    const site = await (await send("/api/admin/site",{cookie:adminCookie})).json();
    assert.equal((await write("/api/admin/site",{...site,registration:false},adminCookie,"PUT")).status,200);
    assert.match((await complete(await attempt("closed"))).headers.get("location"),/closed$/);
    assert.match((await complete(await attempt("fresh"))).headers.get("location"),/dashboard$/);
    const users = await (await send("/api/admin/users?q=discord%40example.test",{cookie:adminCookie})).json();
    assert.equal((await write("/api/admin/users/" + users[0].id,{status:"suspended"},adminCookie,"PATCH")).status,200);
    assert.match((await complete(await attempt("fresh"))).headers.get("location"),/inactive$/);

    const outstanding = await attempt("fresh");
    assert.equal((await write("/api/admin/discord",{enabled:false,clientId},adminCookie,"PUT")).status,200);
    assert.match((await complete(outstanding)).headers.get("location"),/expired$/);
    assert.equal((await write("/api/session",admin)).status,200);
    assert.equal((await write("/api/session",local)).status,200);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    service.close();
    await rm(directory,{recursive:true,force:true});
  }
});
