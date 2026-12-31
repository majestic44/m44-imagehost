import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import sharp from "sharp";
import { createApp } from "../server/app.js";
import { brandedDocument, publicBranding } from "../server/branding.js";
import { defaults, assetFields } from "../src/branding/identity.js";

const credentials = { email: "admin@example.test", password: "test operator passphrase" };
const token = randomBytes(32).toString("hex");
const baseline = Object.fromEntries(Object.entries(defaults).filter(([key]) => !assetFields.includes(key)));

async function launch(directory, setupToken = token) {
  const service = createApp({ directory, setupToken, secureCookies: false });
  const listener = service.app.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const base = `http://127.0.0.1:${listener.address().port}`;
  return {
    base,
    async close() {
      await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
      service.close();
    },
    async request(path, { method = "GET", data, cookie, key, write = true } = {}) {
      const headers = {};
      if (method !== "GET" && write) headers["X-ImageHost-Request"] = "1";
      if (cookie) headers.Cookie = cookie;
      if (key) headers["X-Setup-Token"] = key;
      if (data && !(data instanceof FormData)) headers["Content-Type"] = "application/json";
      return fetch(base + path, { method, headers, body: data instanceof FormData ? data : JSON.stringify(data) });
    },
  };
}

function form(settings, files = {}) {
  const data = new FormData();
  data.append("settings", JSON.stringify(settings));
  for (const [field, value] of Object.entries(files)) data.append(field, new Blob([value]), "upload.bin");
  return data;
}

function ico(png) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt8(8, 6);
  header.writeUInt8(8, 7);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, png]);
}

const bootstrap = (branding = baseline) => ({ branding, admin: credentials, limits: { uploadLimit: 5, storageLimit: 20 } });
const cookieFrom = (response) => response.headers.get("set-cookie").split(";")[0];

test("HTML metadata encodes operator text and the public settings expose only approved properties", () => {
  const name = "</script><script>alert(1)</script>";
  const brand = publicBranding({ branding: JSON.stringify({ name, privateSecret: "hidden", favicon: "javascript:abc" }) });
  assert.equal(brand.privateSecret, undefined);
  assert.equal(brand.favicon, null);
  const document = brandedDocument("<html lang=\"en\"><!-- runtime-branding -->", { ...brand, socialTitle: name });
  assert.ok(document.includes("&lt;/script&gt;"));
  assert.ok(document.includes("\\u003c/script>"));
  assert.ok(!document.includes(name));
});

test("protected bootstrap, runtime branding, asset validation, resets, backups and instance isolation", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "m44-branding-"));
  const volume = join(root, "volume");
  const backup = join(root, "backup");
  const otherVolume = join(root, "other");
  const running = new Set();
  const open = async (directory, setupToken) => {
    const instance = await launch(directory, setupToken);
    running.add(instance);
    return instance;
  };
  const stop = async (instance) => { running.delete(instance); await instance.close(); };
  t.after(async () => { await Promise.all([...running].map(stop)); await rm(root, { recursive: true, force: true }); });
  let server = await open(volume);
  assert.deepEqual(await (await server.request("/api/config")).json(), defaults);
  assert.equal((await server.request("/api/register", { method: "POST", data: credentials })).status, 409);
  assert.equal((await server.request("/api/setup", { method: "POST", key: "wrong", data: form(bootstrap()) })).status, 401);
  assert.equal((await server.request("/api/setup/verify", { method: "POST", key: token })).status, 204);
  const setupResults = await Promise.all([1, 2].map(() => server.request("/api/setup", { method: "POST", key: token, data: form(bootstrap()) })));
  assert.deepEqual(setupResults.map((response) => response.status).sort(), [201, 409]);
  assert.equal((await server.request("/api/setup/verify", { method: "POST", key: token })).status, 409);
  assert.equal((await server.request("/api/admin/branding")).status, 401);

  const upload = await sharp({ create: { width: 8, height: 8, channels: 4, background: "green" } }).png().toBuffer();
  const branded = { ...baseline, name: "Northfield Images", description: "Install description", tabTitle: "Northfield Portal",
    loginTitle: "Welcome back", loginDescription: "Staff access", accent: "#B45BDF", theme: "dark", attribution: false,
    appUrl: "https://portal.example.test", deliveryUrl: "https://cdn.example.test/pictures/", socialTitle: "Northfield Social" };
  const put = (cookie, data, write) => server.request("/api/admin/branding", { method: "PUT", cookie, data, write });
  const login = await server.request("/api/session", { method: "POST", data: credentials });
  assert.equal(login.status, 200);
  const cookie = cookieFrom(login);
  assert.match(login.headers.get("set-cookie"), /HttpOnly/);
  const { user: invitedMember } = await (await server.request("/api/admin/users", {
    method: "POST", cookie, data: { ...credentials, email: "member@example.test" },
  })).json();
  const member = await server.request("/api/session", {
    method: "POST", data: { ...credentials, email: invitedMember.email },
  });
  assert.equal(member.status, 200);
  assert.equal((await put(cookieFrom(member), form({ branding: branded, revision: 1 }))).status, 403);
  assert.equal((await put(cookie, form({ branding: branded, revision: 1 }), false)).status, 403);
  assert.equal((await put(cookie, form({ branding: { ...branded, name: "" }, revision: 1 }))).status, 422);
  assert.equal((await put(cookie, form({ branding: { ...branded, appUrl: "javascript:alert(1)" }, revision: 1 }))).status, 422);
  assert.equal((await put(cookie, form({ branding: { ...branded, accent: "#abc" }, revision: 1 }))).status, 422);
  assert.equal((await put(cookie, form({ branding: { ...branded, theme: "neon" }, revision: 1 }))).status, 422);

  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#1a5533"/></svg>';
  const invalid = [
    Buffer.from("fake png"), upload.subarray(0, 35),
    Buffer.from(svg.replace("<rect", '<script>bad</script><rect')),
    Buffer.from(svg.replace("<rect", '<rect onclick="bad()"')),
    Buffer.from(svg.replace('fill="#1a5533"', 'fill="url(https://example.test/paint)"')),
    Buffer.from(svg.replace('viewBox="0 0 24 24"', 'viewBox="0 0 4000 24"')),
    Buffer.from('<!DOCTYPE svg [<!ENTITY secret "a">]>' + svg),
    Buffer.alloc(2 * 1024 * 1024 + 1),
  ];
  for (const logo of invalid) {
    const result = await put(cookie, form({ branding: branded, revision: 1 }, { logo }));
    assert.equal(result.status, 422, await result.text());
  }
  const wide = await sharp({ create: { width: 2049, height: 1, channels: 3, background: "red" } }).jpeg().toBuffer();
  assert.equal((await put(cookie, form({ branding: branded, revision: 1 }, { logo: wide }))).status, 422);

  const result = await put(cookie, form({ branding: branded, revision: 1 }, { logo: Buffer.from(svg), favicon: ico(upload), socialImage: upload }));
  assert.equal(result.status, 200, await result.clone().text());
  const { branding: saved, revision } = await result.json();
  assert.equal(revision, 2);
  assert.deepEqual(await (await server.request("/api/config")).json(), saved);
  assert.equal(saved.deliveryUrl, "https://cdn.example.test/pictures");
  assert.equal(saved.accent, "#B45BDF");
  assert.equal(saved.attribution, false);
  for (const key of assetFields) {
    const bytes = await server.request(saved[key]);
    assert.equal(bytes.status, 200);
    assert.equal(bytes.headers.get("content-type"), "image/png");
    assert.equal(bytes.headers.get("x-content-type-options"), "nosniff");
  }
  assert.equal((await fetch(server.base + "/favicon.ico", { redirect: "manual" })).headers.get("location"), saved.favicon);
  assert.equal((await put(cookie, form({ branding: baseline, revision: 1 }))).status, 409);
  const library = new FormData();
  library.append("image", new Blob([upload]), "photo.png");
  const hosted = await server.request("/api/images", { method: "POST", cookie, data: library });
  assert.equal(hosted.status, 201);
  const image = await hosted.json();
  const imagePath = "/images/" + image.id + ".png";
  const publish = (visibility, session) => server.request("/api/images/" + image.id, {
    method: "PATCH", cookie: session, data: { visibility },
  });
  assert.equal(image.visibility, "private");
  assert.equal(image.url, saved.appUrl + imagePath);
  assert.equal((await server.request(imagePath, { cookie })).status, 200);
  assert.equal((await server.request(imagePath, { cookie: cookieFrom(member) })).status, 404);
  assert.equal((await server.request(imagePath)).status, 404);
  assert.equal((await publish("unlisted")).status, 401);
  assert.equal((await publish("unlisted", cookieFrom(member))).status, 404);
  assert.equal((await publish("unlisted", cookie)).status, 200);
  const publicImage = (await (await server.request("/api/images", { cookie })).json())[0];
  assert.equal(publicImage.url, saved.deliveryUrl + "/" + image.id + ".png");
  const delivery = await server.request(imagePath, { method: "HEAD" });
  assert.equal(delivery.status, 200);
  assert.equal(delivery.headers.get("content-type"), "image/png");
  assert.match(delivery.headers.get("cache-control"), /no-store/);
  assert.equal((await server.request("/" + image.id)).status, 200);
  assert.equal((await server.request("/images/" + image.id + ".jpg")).status, 404);
  assert.equal((await publish("private", cookie)).status, 200);
  assert.equal((await server.request(imagePath)).status, 404);
  assert.equal((await publish("public", cookie)).status, 200);

  const otherToken = randomBytes(32).toString("hex");
  const independent = await open(otherVolume, otherToken);
  assert.deepEqual(await (await independent.request("/api/config")).json(), defaults);
  assert.equal((await independent.request(saved.logo)).status, 404);
  assert.equal((await independent.request("/api/setup/verify", { method: "POST", key: token })).status, 401);

  const otherSetup = await independent.request("/api/setup", { method: "POST", key: otherToken, data: form(bootstrap()) });
  assert.equal(otherSetup.status, 201);
  const otherLogin = await independent.request("/api/session", { method: "POST", data: credentials });
  assert.equal(otherLogin.status, 200);
  assert.notEqual(cookie.split("=")[0], cookieFrom(otherLogin).split("=")[0]);
  assert.deepEqual(await (await independent.request("/api/session", { cookie })).json(), { user: null });

  await stop(server);
  await cp(volume, backup, { recursive: true });
  server = await open(volume, "");
  assert.deepEqual(await (await server.request("/api/config")).json(), saved);
  assert.equal((await server.request(saved.favicon)).status, 200);
  assert.equal((await server.request("/api/admin/branding", { cookie })).status, 200);
  const restored = await put(cookie, form({ branding: baseline, remove: assetFields, revision }));
  assert.equal(restored.status, 200);
  assert.deepEqual((await restored.json()).branding, defaults);

  const recovered = await open(backup, "");
  assert.deepEqual(await (await recovered.request("/api/config")).json(), saved);
  assert.equal((await recovered.request(saved.logo)).status, 200);
  assert.equal((await recovered.request("/images/" + image.id)).status, 200);
  assert.equal((await recovered.request("/api/setup")).status, 200);
  assert.deepEqual(await (await recovered.request("/api/setup")).json(), { pending: false });
});

