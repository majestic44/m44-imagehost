import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import sharp from "sharp";
import { assetFields, defaults } from "../src/branding/identity.js";

const image = process.argv[2] || "m44-imagehost:branding-test";
const previousImage = process.argv[3] || image;
const tag = "imagehost-test-" + randomBytes(6).toString("hex");
const volume = tag + "-data";
const restored = tag + "-restore";
const token = randomBytes(32).toString("hex");
const credentials = { email: "operator@example.test", password: "test deployment password" };
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", timeout: 60_000 }).trim();
const state = [];

async function start(name, mount, setup = "", tag = image) {
  docker("run", "-d", "--name", name, "-p", "127.0.0.1::8080", "-v", mount + ":/data",
    "-e", "IMAGEHOST_SETUP_TOKEN=" + setup, "-e", "IMAGEHOST_SECURE_COOKIES=false", tag);
  state.push(name);
  const base = "http://" + docker("port", name, "8080/tcp");
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      if ((await fetch(base + "/api/setup")).ok) return base;
    } catch { /* Docker has opened the port while the app is still starting. */ }
    await setTimeout(250);
  }
  throw new Error("Container did not become ready: " + docker("logs", name));
}

try {
  const first = tag + "-first";
  const base = await start(first, volume, token, previousImage);
  const branding = Object.fromEntries(Object.entries(defaults).filter(([key]) => !assetFields.includes(key)));
  if (image !== previousImage) delete branding.footerText;
  branding.name = "Container identity";
  branding.accent = "#AD5546";
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).png().toBuffer();
  const form = new FormData();
  form.append("settings", JSON.stringify({ branding, admin: credentials, limits: { uploadLimit: 5, storageLimit: 20 } }));
  form.append("logo", new Blob([png]), "logo.png");
  const setup = await fetch(base + "/api/setup", {
    method: "POST", headers: { "X-ImageHost-Request": "1", "X-Setup-Token": token }, body: form,
  });
  assert.equal(setup.status, 201, await setup.clone().text());
  const saved = await setup.json();
  const expectedBrand = { ...defaults, ...saved };
  assert.ok(saved.logo);
  const firstLogin = await fetch(base+"/api/session",{method:"POST",body:JSON.stringify(credentials),
    headers:{"Content-Type":"application/json","X-ImageHost-Request":"1"}});
  assert.equal(firstLogin.status,200);
  const firstCookie = firstLogin.headers.get("set-cookie").split(";",1)[0];
  const upload = new FormData(); upload.append("image",new Blob([png]),"upgrade-check.png");
  const uploaded = await fetch(base+"/api/images",{method:"POST",body:upload,headers:{Cookie:firstCookie,"X-ImageHost-Request":"1"}});
  assert.equal(uploaded.status,201);
  const existing = await uploaded.json();
  const published = await fetch(base+"/api/images/"+existing.id,{method:"PATCH",body:JSON.stringify({visibility:"unlisted"}),
    headers:{Cookie:firstCookie,"X-ImageHost-Request":"1","Content-Type":"application/json"}});
  assert.equal(published.status,200);
  docker("stop", first);
  docker("rm", first);
  state.pop();

  const second = tag + "-recreated";
  const recreated = await start(second, volume);
  assert.deepEqual(await (await fetch(recreated + "/api/config")).json(), expectedBrand);
  assert.equal((await fetch(recreated+"/images/"+existing.id+".png")).status,200);
  const retained = await fetch(recreated+"/api/images",{headers:{Cookie:firstCookie}});
  assert.equal(retained.status,200);
  assert.equal((await retained.json())[0].visibility,"unlisted");
  assert.equal((await fetch(recreated + saved.logo)).status, 200);
  const login = await fetch(recreated + "/api/session", { method:"POST", body:JSON.stringify(credentials),
    headers:{"X-ImageHost-Request":"1","Content-Type":"application/json"} });
  assert.equal(login.status,200);
  const cookie = login.headers.get("set-cookie").split(";",1)[0];
  for (const [path, title] of [["/image-studio", "Image Studio"], ["/multi-screen-studio", "Multi-Screen Studio"]]) {
    const response = await fetch(recreated + path,{ headers:{ Cookie:cookie } });
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes(`<title>${title} · ${saved.name}</title>`));
  }
  assert.deepEqual(await (await fetch(recreated + "/api/setup")).json(), { pending: false });
  docker("stop", second);
  docker("volume", "create", restored);
  docker("run", "--rm", "--user", "root", "--entrypoint", "sh", "-v", volume + ":/from:ro", "-v", restored + ":/data",
    image, "-ec", "tar -C /from -cf /tmp/backup.tar .; tar -C /data -xpf /tmp/backup.tar; chown -R node:node /data");
  const recovered = await start(tag + "-recovered", restored);
  assert.deepEqual(await (await fetch(recovered + "/api/config")).json(), expectedBrand);
  assert.equal((await fetch(recovered + saved.logo)).status, 200);
  assert.equal((await fetch(recovered+"/images/"+existing.id+".png")).status,200);
  const nextPassword = "container recovery test password";
  execFileSync("docker",["exec","-i",tag+"-recovered","node","server/recover.js",credentials.email],
    { input:nextPassword+"\n",encoding:"utf8",stdio:["pipe","pipe","pipe"] });
  const afterRecovery=await fetch(recovered+"/api/session",{method:"POST",body:JSON.stringify({...credentials,password:nextPassword}),
    headers:{"X-ImageHost-Request":"1","Content-Type":"application/json"}});
  assert.equal(afterRecovery.status,200);
  assert.equal((await (await fetch(recovered+"/api/session",{headers:{Cookie:firstCookie}})).json()).user,null);
  console.log(image !== previousImage ? "Docker upgrade, session and image persistence, and volume backup/restore verified." :
    "Docker recreation, session and image persistence, and volume backup/restore verified.");
} finally {
  for (const name of state.reverse()) docker("rm", "-f", name);
  for (const name of [restored, volume]) {
    if (docker("volume", "ls", "--filter", "name=" + name, "--format", "{{.Name}}").split("\n").includes(name)) {
      docker("volume", "rm", name);
    }
  }
}
