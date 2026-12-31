import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { unzipSync } from "fflate";
import { chromium, expect } from "@playwright/test";
import { runContract } from "./contract.js";

const run = (...args) => execFileSync("docker",args,{encoding:"utf8",timeout:240_000,stdio:["ignore","pipe","pipe"]}).trim();
const staging = await mkdtemp(join(tmpdir(),"m44-shared-release-"));
const prefix="m44-shared-check-"+randomBytes(6).toString("hex");
const containers=[];
const image=process.argv[3] || "m44-imagehost:shared-check";
const database={ host:"db",port:3306,database:"imagehost_test",username:"imagehost_test",password:randomBytes(24).toString("hex") };
let network=false;
let browser;
try {
  const {version}=JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8"));
  const archive=process.argv[2] || `releases/shared-hosting/M44-ImageHost-v${version}-Shared-Hosting.zip`;
  const files=unzipSync(await readFile(archive));
  assert.ok(files["START-HERE.html"], "The shared-hosting ZIP should contain the offline install guide.");
  const guide=join(staging,"START-HERE.html");
  await writeFile(guide,files["START-HERE.html"]);
  browser=await chromium.launch({channel:process.env.IMAGEHOST_TEST_BROWSER || undefined});
  const offline=await browser.newContext({offline:true});
  let token;
  try {
    const page=await offline.newPage();
    await page.goto(pathToFileURL(guide).href);
    await expect(page.getByRole("heading",{name:"Install M44 ImageHost on IONOS"})).toBeVisible();
    await page.getByRole("button",{name:"Generate setup token"}).click();
    const previousToken=await page.getByLabel("Setup token to paste into ImageHost").inputValue();
    await page.getByRole("button",{name:"Generate setup token"}).click();
    token=await page.getByLabel("Setup token to paste into ImageHost").inputValue();
    assert.match(token,/^[0-9a-f]{64}$/);
    assert.notEqual(token,previousToken);
    const downloading=page.waitForEvent("download");
    await page.getByRole("button",{name:"Download setup-token.txt"}).click();
    const download=await downloading;
    assert.equal(download.suggestedFilename(),"setup-token.txt");
    assert.equal(await readFile(await download.path(),"utf8"),token+"\n");
  } finally { await offline.close(); }
  for (const [name,data] of Object.entries(files)) {
    if (!/^(?:public|private)\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/.test(name) ||
        name.split("/").some((component)=>component===".." || component===".")) continue;
    const destination=join(staging,name);
    await mkdir(dirname(destination),{recursive:true});
    await writeFile(destination,data);
  }
  if (!process.argv[3]) {
    run("build","-f",resolve("test/shared.Dockerfile"),"-t",image,staging);
  }
  run("network","create",prefix); network=true;
  const db=prefix+"-db";
  run("run","-d","--name",db,"--network",prefix,"--network-alias","db","--tmpfs","/var/lib/mysql:rw,noexec,nosuid,size=512m",
    "-e","MARIADB_DATABASE="+database.database,"-e","MARIADB_USER="+database.username,
    "-e","MARIADB_PASSWORD="+database.password,"-e","MARIADB_RANDOM_ROOT_PASSWORD=1","mariadb:11.8","--innodb-buffer-pool-size=64M");
  containers.push(db);
  const web=prefix+"-php";
  run("run","-d","--name",web,"--network",prefix,"-p","127.0.0.1::80",image);
  containers.push(web);
  execFileSync("docker",["exec","-i","-u","www-data",web,"php","-r",
    "umask(0077); file_put_contents('/var/www/private/setup-token.txt', stream_get_contents(STDIN));"],
    {input:token+"\n",encoding:"utf8",stdio:["pipe","pipe","pipe"]});
  const origin="http://"+run("port",web,"80/tcp");
  const base=origin+"/imagehost";
  let healthy=false;
  for(let attempts=0;attempts<60;attempts++){
    try {
      run("exec",db,"healthcheck.sh","--connect","--innodb_initialized");
      if ((await fetch(base+"/api/setup",{redirect:"manual"})).ok) { healthy=true; break; }
    } catch { /* The isolated DB and Apache are still starting. */ }
    await setTimeout(500);
  }
  if (!healthy) {
    const status = await fetch(base+"/api/setup",{redirect:"manual"}).then((response)=>response.status).catch(()=>0);
    throw new Error("Apache or MariaDB did not start (Apache HTTP "+status+").");
  }
  assert.equal((await fetch(origin+"/api/setup")).status,200);
  assert.equal((await fetch(base+"/private/database.json",{redirect:"manual"})).status,302);
  assert.equal((await fetch(base+"/software-notices",{redirect:"manual"})).status,200);
  async function bootstrap({admin,branding,limits,mark}) {
    const page=await browser.newPage();
    try {
      await page.route("**/api/setup/preflight",route=>route.abort(),{times:1});
      await page.goto(base+"/");
      await expect(page).toHaveURL(base+"/setup");
      await expect(page.getByRole("heading",{name:"Hosting checks"})).toBeVisible();
      await expect(page.getByRole("alert")).toContainText("could not run the hosting checks");
      await expect(page.getByRole("button",{name:"Continue",exact:true})).toBeDisabled();
      await page.getByRole("button",{name:"Check again"}).click();
      await expect(page.getByRole("button",{name:"Continue",exact:true})).toBeEnabled();
      await page.getByLabel("Setup token").fill(token);
      await page.getByRole("button",{name:"Continue",exact:true}).click();
      await expect(page.getByRole("heading",{name:"Database",exact:true})).toBeVisible();
      await expect(page.getByLabel("Application name")).toHaveCount(0);
      await expect(page.getByLabel("Administrator email")).toHaveCount(0);
      for (const [label,value] of Object.entries({"Database hostname":database.host,"Database port":database.port,
        "Database name":database.database,"Database user":database.username,"Database password":"wrong-test-password"})) {
        await page.getByLabel(label,{exact:true}).fill(String(value));
      }
      await page.getByRole("button",{name:"Test database and continue"}).click();
      await expect(page.getByRole("alert")).toContainText("The database check failed");
      await expect(page.getByRole("heading",{name:"Database",exact:true})).toBeVisible();
      await page.getByLabel("Database password",{exact:true}).fill(database.password);
      await page.getByRole("button",{name:"Test database and continue"}).click();
      await expect(page.getByRole("heading",{name:"Application identity"})).toBeVisible();
      assert.deepEqual(await (await fetch(base+"/api/setup")).json(),{pending:true});
      await page.getByLabel("Application name").fill(branding.name);
      await page.getByLabel("Application logo",{exact:true}).setInputFiles({name:"mark.png",mimeType:"image/png",buffer:mark});
      await page.getByRole("button",{name:"Continue",exact:true}).click();
      await page.getByLabel("Administrator email").fill(admin.email);
      await page.getByLabel("Administrator password").fill(admin.password);
      await page.getByRole("button",{name:"Continue",exact:true}).click();
      await page.getByLabel("Public application base URL").fill(branding.appUrl);
      await page.getByRole("button",{name:"Continue",exact:true}).click();
      for (const [label,value] of Object.entries({"Maximum image upload (MiB)":limits.uploadLimit,
        "Image storage quota (MiB)":limits.storageLimit})) {
        await page.getByLabel(label,{exact:true}).fill(String(value));
      }
      await page.getByRole("button",{name:"Continue",exact:true}).click();
      await page.getByRole("button",{name:"Complete setup"}).click();
      await expect(page).toHaveURL(base+"/login");
    } finally { await page.close(); }
  }
  await runContract(base,{token,database,bootstrap});
  assert.equal((await fetch(origin+"/api/setup")).status,200);
  assert.equal((await fetch(base+"/private/database.json")).status,404);
  const login=await fetch(base+"/login");
  assert.match(await login.text(),/data-ih-edition="shared-hosting"/);
  const notices=await fetch(base+"/software-notices",{redirect:"manual"});
  assert.equal(notices.status,200);
  assert.match(await notices.text(),/<title>Software Notices/);
  const entries=await (await fetch(base+"/software-notices.json")).json();
  assert.ok(entries.some(({name,text})=>name==="lucide-react" && text.includes("ISC License")));
  assert.deepEqual(await (await fetch(base+"/api/auth/discord")).json(),{enabled:false});
  assert.equal((await fetch(base+"/api/admin/discord")).status,401);
  assert.equal((await fetch(base+"/auth/discord/start",{redirect:"manual"})).headers.get("location"),
    "/imagehost/login?discord=unavailable");
  const newPassword="shared CLI recovery check";
  execFileSync("docker",["exec","-i","-u","www-data",web,"php","/var/www/private/recover.php","admin@example.test"],
    {input:newPassword+"\n",encoding:"utf8",stdio:["pipe","pipe","pipe"]});
  const restored=await fetch(base+"/api/session",{method:"POST",headers:{"Content-Type":"application/json","X-ImageHost-Request":"1"},
    body:JSON.stringify({email:"admin@example.test",password:newPassword})});
  assert.equal(restored.status,200);
  const adminCookie=restored.headers.get("set-cookie").split(";",1)[0];
  const discordAdmin=await fetch(base+"/api/admin/discord",{headers:{Cookie:adminCookie}});
  assert.deepEqual(await discordAdmin.json(),{enabled:false,clientId:"",callback:"",available:false});
  const options={method:"PUT",headers:{Cookie:adminCookie,"Content-Type":"application/json","X-ImageHost-Request":"1"}};
  const clientId="141717950001234567";
  assert.equal((await fetch(base+"/api/admin/discord",{...options,body:JSON.stringify({enabled:true,clientId})})).status,422);
  assert.equal((await fetch(base+"/api/admin/discord",{...options,body:JSON.stringify({enabled:false,clientId})})).status,200);
  const discordAccount=await fetch(base+"/api/account/discord",{headers:{Cookie:adminCookie}});
  assert.deepEqual(await discordAccount.json(),{enabled:false,linked:false});
  console.log("Apache and MariaDB release contract passed for a prefixed installation.");
} finally {
  if(browser) await browser.close();
  for (const container of containers.reverse()) run("rm","-fv",container);
  if(network) run("network","rm",prefix);
  await rm(staging,{recursive:true,force:true});
}
