import { expect,test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assetFields,defaults } from "../src/branding/identity.js";
import { createApp } from "../server/app.js";

test("self-hosted sign-in, notices, and collaboration navigation work under a base path",async ({page,browser})=>{
  const directory=await mkdtemp(join(tmpdir(),"m44-release-browser-"));
  const token=randomBytes(32).toString("hex");
  const service=createApp({directory,setupToken:token,secureCookies:false,basePath:"/host"});
  const listener=service.app.listen(0,"127.0.0.1");
  await once(listener,"listening");
  const base=`http://127.0.0.1:${listener.address().port}/host`;
  const visitor=await browser.newContext();
  try {
    const admin={email:"test@example.test",password:"test release passphrase"};
    const branding={...Object.fromEntries(Object.entries(defaults).filter(([key])=>!assetFields.includes(key))),
      appUrl:base,name:"Release Workspace",footerText:"Managed image workspace"};
    const form=new FormData();
    form.set("settings",JSON.stringify({admin,branding,limits:{uploadLimit:5,storageLimit:50}}));
    const setup=await page.request.post(base+"/api/setup",{multipart:{settings:form.get("settings")},
      headers:{"X-Setup-Token":token,"X-ImageHost-Request":"1"}});
    expect(setup.status()).toBe(201);
    await page.setViewportSize({width:768,height:1024});
    await page.goto(base+"/");
    await expect(page).toHaveURL(base+"/login");
    await expect(page.getByRole("heading",{name:"Sign in"})).toBeVisible();
    await expect(page.getByText("Managed image workspace")).toBeVisible();
    expect((await page.request.get(base+"/demo")).status()).toBe(404);
    expect((await page.request.get(base+"/demo-assets/landscape.png")).status()).toBe(404);
    await page.getByRole("link",{name:"Software Notices",exact:true}).click();
    await expect(page).toHaveURL(base+"/software-notices");
    await expect(page.getByRole("heading",{name:"Software Notices"})).toBeVisible();
    await page.getByRole("searchbox",{name:"Filter by package or license"}).fill("lucide-react");
    await page.locator("summary").filter({hasText:"lucide-react"}).click();
    await expect(page.locator("details[open] pre")).toContainText("ISC License");
    const download = page.getByRole("link",{name:"Download plain text"});
    await expect(download).toHaveAttribute("href","/host/software-notices.txt");
    expect(await (await page.request.get(base+"/software-notices.txt")).text()).toContain("Third-party software notices");
    const other=await visitor.newPage();
    await page.setViewportSize({width:390,height:820});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const signedIn=await page.request.post(base+"/api/session",{data:admin,headers:{"X-ImageHost-Request":"1"}});
    expect(signedIn.status()).toBe(200);
    const savedOptions=await page.request.put(base+"/api/admin/site",{data:{registration:true,galleries:false,defaultVisibility:"private"},
      headers:{"X-ImageHost-Request":"1"}});
    expect(savedOptions.status()).toBe(200);
    expect(await (await page.request.get(base+"/api/images")).json()).toEqual([]);
    await page.setViewportSize({width:768,height:1024});
    await page.goto(base+"/dashboard");
    const administration=page.getByRole("navigation",{name:"Administration"});
    await expect(administration.getByRole("link",{name:"User Management"})).toBeVisible();
    await expect(page.getByRole("navigation",{name:"Account",exact:true}).getByRole("link",{name:"My Profile"})).toBeVisible();
    await other.setViewportSize({width:390,height:820});
    const discordStatus=other.waitForResponse(response=>new URL(response.url()).pathname==="/host/api/auth/discord");
    await other.goto(base+"/register");
    await expect(other).toHaveURL(base+"/register");
    expect(await (await discordStatus).json()).toEqual({enabled:false});
    await expect(other.getByRole("link",{name:"Continue with Discord"})).toHaveCount(0);
    await other.getByLabel("Email",{exact:true}).fill("new-member@example.test");
    await other.getByLabel("Password",{exact:true}).fill("test member passphrase");
    await other.getByRole("button",{name:"Create account",exact:true}).click();
    await expect(other).toHaveURL(base+"/dashboard");
    await expect(other.getByRole("heading",{name:"My workspace"})).toBeVisible();
    await expect(other.getByRole("navigation",{name:"Main navigation"})).not.toBeVisible();
    await other.getByRole("button",{name:"Expand sidebar"}).click();
    await expect(other.getByRole("link",{name:"Organizations",exact:true})).toBeVisible();
    await expect(other.getByRole("link",{name:"Collections",exact:true})).toBeVisible();
    await expect(other.getByRole("link",{name:"Shared with Me",exact:true})).toBeVisible();
    await expect(other.getByRole("navigation",{name:"Administration"})).toHaveCount(0);
    await other.getByRole("navigation",{name:"Account",exact:true}).getByRole("link",{name:"My Profile"}).click();
    await expect(other.getByRole("heading",{name:"My Profile"})).toBeVisible();
    expect((await other.request.get(base+"/api/admin/users")).status()).toBe(403);
    await administration.getByRole("link",{name:"User Management"}).click();
    await expect(page.getByRole("heading",{name:"User Management"})).toBeVisible();
    await expect(page.locator("summary").filter({hasText:"new-member@example.test"})).toBeVisible();
  } finally {
    await visitor.close();
    listener.closeAllConnections();
    await new Promise((resolve)=>listener.close(resolve));
    service.close();
    await rm(directory,{recursive:true,force:true});
  }
});
