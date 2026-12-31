import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { assetFields, defaults } from "../src/branding/identity.js";

function client(base) {
  let cookie = "";
  return async (path, method = "GET", data, status = 200, token) => {
    const headers = { "X-ImageHost-Request": "1" };
    if (cookie) headers.Cookie = cookie;
    if (token) headers["X-Setup-Token"] = token;
    if (data && !(data instanceof FormData)) headers["Content-Type"] = "application/json";
    const res = await fetch(base + path, {
      method, headers, redirect:"manual", body: data instanceof FormData ? data : data ? JSON.stringify(data) : undefined,
    });
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";",1)[0];
    assert.equal(res.status,status,`${method} ${path}: ${res.status !== status ? await res.clone().text() : ""}`);
    return res;
  };
}
const decoded = (promise) => promise.then((response) => response.json());
const admin = { email:"admin@example.test",password:"test administrator password" };
const contributor = { email:"contributor@example.test",password:"test contributor password" };
const viewer = { email:"viewer@example.test",password:"test viewer password" };
const outsider = { email:"outsider@example.test",password:"test outsider password" };

function multipart(data, asset) {
  const form=new FormData();
  form.append("settings",JSON.stringify(data));
  if (asset) form.append("logo",new Blob([asset],{type:"image/png"}),"mark.png");
  return form;
}

async function fixture(format, width, height) {
  const bytes=await sharp({create:{width,height,channels:3,background:"#528AFF"}}).toFormat(format).toBuffer();
  const form=new FormData();
  form.append("image",new Blob([bytes]),"original-"+format);
  return form;
}

export async function runContract(base, { token, database, bootstrap } = {}) {
  const anonymous = client(base), owner = client(base), editor = client(base), observer = client(base), stranger = client(base);
  const branding=Object.fromEntries(Object.entries(defaults).filter(([key])=>!assetFields.includes(key)));
  branding.appUrl=base;
  const mark=await sharp({create:{width:16,height:16,channels:4,background:"#4477aa"}}).png().toBuffer();
  const settings={branding,admin,limits:{uploadLimit:5,storageLimit:50},...(database ? {database} : {})};
  if (database) {
    const preflight=await decoded(anonymous("/api/setup/preflight"));
    assert.equal(preflight.ready,true,JSON.stringify(preflight));
    await anonymous("/api/setup/database","POST",database,204,token);
  }
  await anonymous("/api/setup","POST",multipart(settings,mark),401,"wrong");
  if (bootstrap) await bootstrap({ ...settings,token,mark });
  else await anonymous("/api/setup","POST",multipart(settings,mark),201,token);
  const installed=await decoded(anonymous("/api/config"));
  assert.equal((await anonymous(installed.logo)).headers.get("content-type"),"image/png");
  await anonymous("/api/setup/verify","POST",undefined,409,token);
  await owner("/api/session","POST",{...admin,email:" ADMIN@EXAMPLE.TEST "});
  assert.equal((await decoded(owner("/api/session"))).user.role,"admin");
  assert.equal((await anonymous("/","GET",undefined,302)).headers.get("location"),new URL(base+"/login").pathname);
  assert.equal((await owner("/","GET",undefined,302)).headers.get("location"),new URL(base+"/dashboard").pathname);
  const freshOptions=await decoded(anonymous("/api/site"));
  assert.deepEqual(freshOptions,{
    registration:false,landing:false,demo:false,galleries:false,defaultVisibility:"private",repositoryUrl:"",
  });
  await anonymous("/demo","GET",undefined,404);
  await anonymous("/galleries","GET",undefined,404);
  await editor("/api/register","POST",contributor,403);
  const changed=await decoded(owner("/api/admin/site","PUT",{
    ...freshOptions,registration:true,galleries:true,landing:true,demo:true,repositoryUrl:"https://example.test/source",
  }));
  assert.deepEqual(changed,{...freshOptions,registration:true,galleries:true});
  assert.deepEqual(await decoded(anonymous("/api/site")),changed);
  await anonymous("/demo","GET",undefined,404);
  assert.equal((await anonymous("/","GET",undefined,302)).headers.get("location"),new URL(base+"/login").pathname);
  await editor("/api/register","POST",contributor,201);
  const invite=await decoded(owner("/api/admin/users","POST",{email:viewer.email},201));
  await observer("/api/account/activate","POST",{code:invite.code,password:viewer.password},204);
  await anonymous("/api/account/activate","POST",{code:invite.code,password:viewer.password},400);
  await observer("/api/session","POST",viewer);
  await stranger("/api/register","POST",outsider,201);
  const editorAccount=(await decoded(editor("/api/session"))).user;
  await editor("/api/admin/users","GET",undefined,403);
  await owner("/api/admin/users/"+(await decoded(owner("/api/session"))).user.id,"PATCH",{status:"suspended"},409);
  await editor("/api/account","PATCH",{displayName:"Test editor",biography:"Shared contract",appearance:"light"});
  assert.equal((await decoded(editor("/api/account"))).appearance,"light");
  await editor("/api/account/credentials","PUT",{currentPassword:contributor.password,password:"replacement test password"},204);
  assert.equal((await decoded(editor("/api/session"))).user,null);
  const editorPassword="replacement test password";
  await editor("/api/session","POST",contributor,401);
  await editor("/api/session","POST",{...contributor,password:editorPassword});
  const activeSessions=await decoded(editor("/api/account/sessions"));
  assert.equal(Number(activeSessions[0].current),1);

  const images=[];
  for (const [mime,format,extension,w,h] of [["image/png","png","png",18,11],["image/jpeg","jpeg","jpg",11,18],["image/webp","webp","webp",14,14]]) {
    const image=await decoded(editor("/api/images","POST",await fixture(format,w,h),201));
    images.push(image);
    assert.ok(image.url.endsWith("."+extension));
    assert.deepEqual([image.width,image.height,image.visibility],[w,h,"private"]);
    await anonymous(image.preview,"GET",undefined,404);
    await stranger(image.preview,"GET",undefined,404);
    const blob=await editor(image.preview);
    assert.equal(blob.headers.get("content-type"),mime);
    const metadata=await sharp(Buffer.from(await blob.arrayBuffer())).metadata();
    assert.deepEqual([metadata.width,metadata.height,metadata.format],[w,h,format]);
  }
  assert.equal((await decoded(stranger("/api/images"))).length,0);
  const [first,second,third]=images;
  await stranger("/api/images/"+first.id,"PATCH",{visibility:"public"},404);
  await editor(`/api/images/${first.id}/shares`,"POST",{email:viewer.email},204);
  const grants=await decoded(editor(`/api/images/${first.id}/shares`));
  assert.equal(grants.users[0].email,viewer.email);
  await observer(first.preview);
  await editor(`/api/images/${first.id}/shares/users/${invite.user.id}`,"DELETE",undefined,204);
  await observer(first.preview,"GET",undefined,404);
  const customBrand={...branding,deliveryUrl:"https://cdn.example.test"};
  await owner("/api/admin/branding","PUT",multipart({branding:customBrand,revision:1}));
  const unlisted=await decoded(editor("/api/images/"+first.id,"PATCH",{visibility:"unlisted"}));
  assert.equal(unlisted.url,`https://cdn.example.test/${first.id}.png`);
  const head=await anonymous(first.preview,"HEAD");
  assert.equal(head.headers.get("content-type"),"image/png");
  assert.match(head.headers.get("cache-control"),/no-store/);
  await anonymous("/"+first.id);
  await anonymous("/images/"+first.id);
  await anonymous("/images/"+first.id+".jpg","GET",undefined,404);
  assert.match((await anonymous(first.preview+"?download=1")).headers.get("content-disposition"),/^attachment/);
  await editor("/api/images/"+second.id,"DELETE",undefined,204);
  await editor(second.preview,"GET",undefined,404);

  const org=await decoded(owner("/api/organizations","POST",{name:"Design unit"},201));
  const path="/api/organizations/"+org.id;
  await stranger(path,"GET",undefined,404);
  for (const [account,request,role] of [[contributor,editor,"contributor"],[viewer,observer,"viewer"]]) {
    const join=await decoded(owner(path+"/invites","POST",{email:account.email,role},201));
    await stranger("/api/organization-invites","POST",{code:join.code},404);
    await request("/api/organization-invites","POST",{code:join.code});
  }
  const orgQuery="?org="+org.id;
  await observer("/api/images"+orgQuery,"POST",await fixture("png",15,10),403);
  const orgImage=await decoded(editor("/api/images"+orgQuery,"POST",await fixture("png",15,10),201));
  await observer(orgImage.preview);
  await observer("/api/images/"+orgImage.id,"PATCH",{name:"viewer attempted rename"},404);
  await editor("/api/images/"+orgImage.id,"PATCH",{name:"Team image"});
  await editor("/api/images/"+orgImage.id,"PATCH",{visibility:"public"},403);
  await owner(`/api/collections`,"POST",{name:"Team grouping",org:org.id},201);
  await editor(path,"PATCH",{name:"No"},403);
  await owner(path+"/members/"+editorAccount.id,"PATCH",{role:"manager"},204);
  await editor("/api/images/"+orgImage.id,"PATCH",{visibility:"private"});
  await editor(path,"PATCH",{name:"Managed unit"});
  await owner(path+"/ownership","POST",{user:editorAccount.id},204);
  await owner(path,"DELETE",undefined,403);
  await editor(path+"/members/"+invite.user.id,"DELETE",undefined,204);
  await observer(orgImage.preview,"GET",undefined,404);
  await stranger(orgImage.preview,"GET",undefined,404);

  const collection=await decoded(editor("/api/collections","POST",{name:"Public study"},201));
  const collectionPath="/api/collections/"+collection.id;
  await editor(collectionPath+"/images/"+third.id,"PUT",undefined,204);
  await editor(collectionPath+"/images/"+first.id,"PUT",undefined,204);
  await editor(collectionPath+"/shares","POST",{email:viewer.email},204);
  await observer(third.preview);
  await editor(collectionPath+"/shares/users/"+invite.user.id,"DELETE",undefined,204);
  await observer(third.preview,"GET",undefined,404);
  await editor("/api/images/"+third.id,"PATCH",{visibility:"public"});
  await editor(collectionPath,"PATCH",{name:"Public study",public:true,cover:third.id});
  const publicGallery=await decoded(anonymous("/api/galleries/"+collection.id));
  assert.deepEqual(publicGallery.images.map(({id})=>id),[third.id]);
  assert.equal(publicGallery.owner,undefined);

  await owner("/api/admin/users/"+editorAccount.id,"PATCH",{quota:1});
  const oversized=await sharp(randomBytes(800*800*3),{raw:{width:800,height:800,channels:3}}).png().toBuffer();
  const upload=new FormData(); upload.append("image",new Blob([oversized]),"large.png");
  await editor("/api/images","POST",upload,409);
  await owner("/api/admin/users/"+editorAccount.id,"PATCH",{status:"suspended"});
  assert.equal((await decoded(editor("/api/session"))).user,null);
  await editor("/api/session","POST",{...contributor,password:editorPassword},401);
  await owner("/api/admin/users/"+editorAccount.id,"PATCH",{status:"active"});
  await editor("/api/session","POST",{...contributor,password:editorPassword});
  const recovered=await decoded(owner("/api/admin/users/"+editorAccount.id+"/recovery","POST"));
  await anonymous("/api/account/activate","POST",{code:recovered.code,password:"new recovery test password"},204);
  assert.equal((await decoded(editor("/api/session"))).user,null);
  await editor("/api/session","POST",{...contributor,password:"new recovery test password"});
  await editor("/api/session","DELETE",undefined,204);
  assert.equal((await decoded(editor("/api/session"))).user,null);
  const options=await decoded(owner("/api/admin/site"));
  await owner("/api/admin/site","PUT",{...options,registration:false,galleries:false,demo:false});
  await anonymous("/api/register","POST",{email:"closed@example.test",password:"unused test password"},403);
  await anonymous("/api/galleries/"+collection.id,"GET",undefined,404);
  await anonymous("/demo","GET",undefined,404);
  assert.equal((await decoded(owner("/api/admin/health"))).configured,true);
  assert.ok((await decoded(owner("/api/admin/audit"))).some((event) => event.action === "account.recovery_redeemed"));
}
