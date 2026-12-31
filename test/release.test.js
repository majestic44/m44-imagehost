import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { createApp } from "../server/app.js";
import { filesystemStorage } from "../server/assets.js";
import { digest, hashPassword } from "../server/auth.js";
import { runContract } from "./contract.js";

test("release contract on SQLite under a base path", async () => {
  const directory=await mkdtemp(join(tmpdir(),"imagehost-release-"));
  const token=randomBytes(32).toString("hex");
  const service=createApp({ directory, setupToken:token, secureCookies:false, basePath:"/imagehost" });
  const listener=service.app.listen(0,"127.0.0.1");
  await once(listener,"listening");
  try {
    await runContract(`http://127.0.0.1:${listener.address().port}/imagehost`,{token});
  } finally {
    await new Promise((resolve)=>listener.close(resolve));
    service.close();
    await rm(directory,{recursive:true,force:true});
  }
});

test("existing databases migrate private images and reject expired sessions", async () => {
  const directory=await mkdtemp(join(tmpdir(),"imagehost-legacy-"));
  const location=join(directory,"imagehost.sqlite");
  const user="cb00e81d-d662-47a1-9ce1-de8de48535bc";
  const key="7bc76a40-daf5-4705-9f14-c9b37f909f37";
  const stored=await sharp({create:{width:5,height:9,channels:3,background:"#5682f0"}}).png().toBuffer();
  const object=filesystemStorage(join(directory,"objects")).putSync({bytes:stored,extension:"png"});
  const rawCookie=randomBytes(32).toString("hex");
  const name="imagehost_session_"+user.replaceAll("-","");
  const legacy=new DatabaseSync(location);
  legacy.exec(`
    CREATE TABLE installation(id INTEGER PRIMARY KEY, branding TEXT, upload_limit INTEGER, storage_limit INTEGER, revision INTEGER);
    CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT UNIQUE, password TEXT,role TEXT);
    CREATE TABLE sessions(id TEXT PRIMARY KEY, user_id TEXT, expires INTEGER);
    CREATE TABLE images(id TEXT PRIMARY KEY, object_id TEXT,mime TEXT,owner TEXT,name TEXT,size INTEGER,created INTEGER);
  `);
  const password="legacy test password";
  legacy.prepare("INSERT INTO installation VALUES(1,'{}',5,20,1)").run();
  legacy.prepare("INSERT INTO users VALUES(?,?,?,'admin')").run(user,"legacy@example.test",await hashPassword(password));
  legacy.prepare("INSERT INTO sessions VALUES(?,?,?)").run(digest(rawCookie),user,Date.now()-1);
  legacy.prepare("INSERT INTO images VALUES(?,?,?,?,?,?,?)").run(key,object.id,"image/png",user,"legacy.png",stored.length,Date.now());
  legacy.close();
  const app=createApp({directory,secureCookies:false});
  const listener=app.app.listen(0,"127.0.0.1");
  await once(listener,"listening");
  try {
    const base="http://127.0.0.1:"+listener.address().port;
    const expired=await fetch(base+"/api/session",{headers:{Cookie:name+"="+rawCookie}});
    assert.equal((await expired.json()).user,null);
    assert.equal((await fetch(base+"/images/"+key)).status,404);
    const login=await fetch(base+"/api/session",{method:"POST",headers:{"Content-Type":"application/json","X-ImageHost-Request":"1"},
      body:JSON.stringify({email:"legacy@example.test",password})});
    assert.equal(login.status,200);
    const cookie=login.headers.get("set-cookie").split(";",1)[0];
    const images=await (await fetch(base+"/api/images",{headers:{Cookie:cookie}})).json();
    assert.deepEqual(images.map(({id,visibility})=>[id,visibility]),[[key,"private"]]);
    assert.equal((await fetch(base+"/images/"+key,{headers:{Cookie:cookie}})).status,200);
  } finally {
    await new Promise((resolve)=>listener.close(resolve));
    app.close();
    await rm(directory,{recursive:true,force:true});
  }
});
