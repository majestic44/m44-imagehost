import { useState } from "react";
import { api, route } from "../api.js";
import Library, { ImageCards, Sharing } from "./Library.jsx";
import { DiscordSettings } from "./Discord.jsx";
import { displayBytes, Field, imageForm, Link, localDate, Status, useMutation, useResource } from "./common.jsx";

const params = new URLSearchParams(window.location.search);
const primary = "ih-button ih-primary";
const secondary = "ih-button ih-secondary";
const body = (event) => { event.preventDefault(); return Object.fromEntries(new FormData(event.currentTarget)); };
const roles = ["viewer","contributor","manager"];

export function Organizations() {
  const id = params.get("org");
  const list = useResource("/api/organizations");
  const detail = useResource(id ? "/api/organizations/"+encodeURIComponent(id) : null);
  const mutation = useMutation();
  const [code, setCode] = useState("");
  const [logoVersion, refreshLogo] = useState(0);
  const org = detail.value;
  if (id && !org) return <Status error={detail.error} notice={!detail.error ? "Loading organization…" : ""} />;
  if (!org) return <div className="ih-page"><h1>Organizations</h1>
    <section className="ih-card ih-form-card"><h2>Your workspaces</h2>
      {list.value?.map((item) => <Link key={item.id} to={"/organizations?org="+item.id}>{item.name} · {item.role}</Link>)}
      {list.value?.length === 0 && <p>No organizations yet.</p>}
    </section>
    <form className="ih-card ih-form-card" onSubmit={(event) => {
      const data = body(event);
      mutation.run(async () => {
        const next = await api("/api/organizations",{method:"POST",data});
        window.location.assign(route("/organizations?org="+next.id));
      });
    }}><h2>Create an organization</h2><Field label="Organization name" name="name" maxLength={100} required />
      <Field label="Description" name="description" maxLength={500} />
      <button className={primary} disabled={mutation.busy}>Create organization</button>
    </form>
    <form className="ih-card ih-form-card" onSubmit={(event) => {
      const data = body(event);
      mutation.run(async () => {
        const next = await api("/api/organization-invites",{method:"POST",data});
        window.location.assign(route("/organizations?org="+next.id));
      });
    }}><h2>Join an organization</h2><Field label="Invitation code" name="code" pattern="[a-f0-9]{64}" required />
      <button className={secondary} disabled={mutation.busy}>Accept invitation</button>
    </form><Status error={list.error || mutation.status.error} notice={mutation.status.notice} />
  </div>;

  const base = "/api/organizations/"+org.id;
  const canManage = org.role === "manager" || org.role === "owner";
  const update = (suffix,method,data,notice) => mutation.run(async () => {
    await api(base+suffix,{method,data}); await detail.reload();
  },notice);
  return <div className="ih-page">
    <Link to="/organizations">All organizations</Link>
    <header className="ih-content-head"><div className="ih-inline">
      {org.hasLogo ? <img className="ih-avatar" alt="" src={route(base+"/logo?v="+logoVersion)} /> : null}
      <div><h1>{org.name}</h1><p>{org.description}</p><p className="ih-muted">{org.imageCount} images · {displayBytes(org.bytes)} · {org.role}</p></div>
    </div><Link to={"/collections?org="+org.id}>Workspace collections</Link></header>
    <Library org={org.id} canUpload={org.role !== "viewer"} />
    <section className="ih-card ih-form-card"><h2>Members</h2>
      {org.members.map((member) => <div className="ih-inline" key={member.id}>
        <span>{member.displayName || member.email || "Workspace member"} · {member.role}</span>
        {canManage && member.role !== "owner" && <>
          <Field label="Membership role"><select value={member.role} disabled={mutation.busy} onChange={(event) =>
            update("/members/"+member.id,"PATCH",{role:event.target.value},"Member role updated.")}>
            {roles.map((role) => <option key={role} value={role}>{role}</option>)}</select></Field>
          <button className={secondary} disabled={mutation.busy} onClick={() => {
            if (window.confirm("Remove this member’s access to the organization?")) update("/members/"+member.id,"DELETE",undefined,"Member removed.");
          }}>Remove member</button>
          {org.role === "owner" && <button className={secondary} disabled={mutation.busy} onClick={() => {
            if (window.confirm("Transfer ownership to this member? Your role will become Manager.")) update("/ownership","POST",{user:member.id},"Ownership transferred.");
          }}>Transfer ownership</button>}
        </>}
      </div>)}
    </section>
    {canManage && <>
      <form className="ih-card ih-form-card" onSubmit={(event) => {
        const data = body(event);
        mutation.run(async () => setCode((await api(base+"/invites",{method:"POST",data})).code),"Invitation created.");
      }}><h2>Invite a member</h2>
        <Field label="Invitee email" name="email" type="email" required />
        <Field label="Invitee role"><select name="role">{roles.map((role) => <option key={role} value={role}>{role}</option>)}</select></Field>
        <button className={primary} disabled={mutation.busy}>Create invitation</button>
        {code && <Field label="Share this one-time code with the invitee" readOnly value={code} />}
      </form>
      <form className="ih-card ih-form-card" onSubmit={(event) => update("","PATCH",body(event),"Workspace settings saved.")}>
        <h2>Workspace settings</h2><Field label="Organization name" name="name" maxLength={100} defaultValue={org.name} required />
        <Field label="Description" name="description" maxLength={500} defaultValue={org.description} />
        <Field label="Organization logo"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => {
          const file = event.target.files[0]; event.target.value = "";
          if (file) mutation.run(async () => {
            await api(base+"/logo",{method:"POST",data:imageForm(file)}); refreshLogo((version) => version+1); await detail.reload();
          },"Organization logo updated.");
        }} /></Field>
        <button className={primary} disabled={mutation.busy}>Save workspace settings</button>
        {org.role === "owner" && <button type="button" className={secondary} disabled={mutation.busy} onClick={() => {
          if (window.confirm("Permanently delete this empty organization?")) mutation.run(async () => {
            await api(base,{method:"DELETE"}); window.location.assign(route("/organizations"));
          });
        }}>Delete organization</button>}
      </form>
    </>}
    <Status {...mutation.status} />
  </div>;
}

export function Collections() {
  const id = params.get("id");
  const orgId = params.get("org");
  const orgQuery = orgId ? "?org="+encodeURIComponent(orgId) : "";
  const listing = useResource(id ? null : "/api/collections"+orgQuery);
  const org = useResource(orgId ? "/api/organizations/"+encodeURIComponent(orgId) : null);
  const group = useResource(id ? "/api/collections/"+encodeURIComponent(id) : null);
  const source = useResource(group.value?.editable ? "/api/images"+(group.value.org_id ? "?org="+group.value.org_id : "") : null);
  const mutation = useMutation();
  const [sharing, setSharing] = useState(false);
  if (id && !group.value) return <Status error={group.error} notice={!group.error ? "Loading collection…" : ""} />;
  if (!group.value) return <div className="ih-page"><h1>Collections</h1>
    {orgId && <Link to={"/organizations?org="+orgId}>Back to organization</Link>}
    <section className="ih-card ih-form-card"><h2>{org.value?.name || "My collections"}</h2>
      {listing.value?.map((item) => <Link key={item.id} to={"/collections?id="+item.id+(orgId ? "&org="+orgId : "")}>{item.name}</Link>)}
      {listing.value?.length === 0 && <p>No collections yet.</p>}
    </section>
    {(!orgId || ["manager","owner"].includes(org.value?.role)) && <form className="ih-card ih-form-card" onSubmit={(event) => {
      const data = body(event);
      mutation.run(async () => {
        const item = await api("/api/collections",{method:"POST",data:{...data,org:orgId}});
        window.location.assign(route("/collections?id="+item.id+(orgId ? "&org="+orgId : "")));
      });
    }}><h2>Create collection</h2><Field label="Name" name="name" required maxLength={100} /><Field label="Description" name="description" maxLength={500} />
      <button className={primary} disabled={mutation.busy}>Create collection</button>
    </form>}
    <Status error={listing.error || org.error || mutation.status.error} notice={mutation.status.notice} />
  </div>;

  const item = group.value;
  const base = "/api/collections/"+item.id;
  const update = (suffix, method, data, notice) => mutation.run(async () => {
    await api(base+suffix,{method,data}); await group.reload();
  },notice);
  const cover = item.images.find((image) => image.id === item.cover);
  return <div className="ih-page"><Link to={"/collections"+orgQuery}>Back to collections</Link>
    <header><h1>{item.name}</h1><p>{item.description}</p></header>
    {cover && <img className="ih-collection-cover" src={route(cover.preview)} alt={cover.name} />}
    {item.public ? <Link to={"/gallery?id="+item.id}>Open public gallery</Link> : null}
    <ImageCards images={item.images} mutate={mutation} reload={group.reload} org={item.org_id} compact />
    {item.editable && <>
      <form className="ih-card ih-form-card" onSubmit={(event) => {
        const { name,description,cover,public: publish } = body(event);
        update("","PATCH",{name,description,cover:cover || null,public:publish === "on"},"Collection saved.");
      }}>
        <h2>Collection settings</h2>
        <Field label="Name" name="name" defaultValue={item.name} maxLength={100} required />
        <Field label="Description" name="description" defaultValue={item.description} maxLength={500} />
        <Field label="Cover image"><select name="cover" defaultValue={item.cover || ""}><option value="">None</option>
          {item.images.map((image) => <option key={image.id} value={image.id}>{image.name}</option>)}</select></Field>
        <label className="ih-inline"><input name="public" type="checkbox" defaultChecked={Boolean(item.public)} /> Publish gallery</label>
        <p className="ih-muted">Only images with Public visibility appear in the gallery.</p>
        <button className={primary} disabled={mutation.busy}>Save collection</button>
      </form>
      <form className="ih-card ih-form-card" onSubmit={(event) => update("/images/"+body(event).image,"PUT",undefined,"Image added.")}>
        <h2>Collection images</h2>
        <Field label="Add a workspace image"><select name="image" defaultValue="" required><option value="" disabled>Choose image</option>
          {source.value?.filter((image) => !item.images.some((existing) => existing.id === image.id))
            .map((image) => <option key={image.id} value={image.id}>{image.name}</option>)}</select></Field>
        <button className={secondary} disabled={mutation.busy}>Add image</button>
        {item.images.map((image) => <div className="ih-inline" key={image.id}><span>{image.name}</span>
          <button className={secondary} type="button" disabled={mutation.busy} onClick={() =>
            update("/images/"+image.id,"DELETE",undefined,"Image removed from collection.")}>Remove from collection</button></div>)}
      </form>
      <section className="ih-card ih-form-card"><button className={secondary} onClick={() => setSharing(!sharing)}>Collection sharing</button>
        {sharing && <Sharing type="collections" id={item.id} />}
        <button className={secondary} disabled={mutation.busy} onClick={() => {
          if (window.confirm("Delete this collection and its gallery? The original images stay in the workspace.")) mutation.run(async () => {
            await api(base,{method:"DELETE"}); window.location.assign(route("/collections"+orgQuery));
          });
        }}>Delete collection</button></section>
    </>}
    <Status error={source.error || mutation.status.error} notice={mutation.status.notice} />
  </div>;
}

export function Shared() {
  const [offset, page] = useState(0);
  const images = useResource("/api/shared/images?offset="+offset);
  const groups = useResource("/api/shared/collections");
  const mutation = useMutation();
  return <div className="ih-page"><h1>Shared with Me</h1>
    <section className="ih-card ih-form-card"><h2>Shared images</h2>
      {images.value?.length ? <ImageCards images={images.value.slice(0,50)} mutate={mutation} compact /> : <p>No shared images.</p>}
      <div className="ih-inline">{offset > 0 && <button className={secondary} onClick={() => page(offset - 50)}>Previous images</button>}
        {images.value?.length > 50 && <button className={secondary} onClick={() => page(offset + 50)}>Next images</button>}</div>
    </section>
    <section className="ih-card ih-form-card"><h2>Shared collections</h2>
      {groups.value?.map((group) => <Link key={group.id} to={"/collections?id="+group.id}>{group.name}</Link>)}
      {groups.value?.length === 0 && <p>No shared collections.</p>}
    </section>
    <Status error={images.error || groups.error || mutation.status.error} notice={mutation.status.notice} />
  </div>;
}

const boolNames = { registration:"Public registration", landing:"Public landing page", demo:"Interactive demo", galleries:"Public galleries" };
const selfHosted = document.documentElement.hasAttribute("data-ih-self-hosted");
const accessFields = Object.entries(boolNames).filter(([key]) => !selfHosted || key === "registration" || key === "galleries");
export function SecuritySettings() {
  const settings = useResource("/api/admin/site");
  const audit = useResource("/api/admin/audit");
  const mutation = useMutation();
  return <div className="ih-page"><h1>Security and public access</h1>
    {settings.value && <form className="ih-card ih-form-card" onSubmit={(event) => {
      const data = body(event);
      mutation.run(async () => {
        settings.set(await api("/api/admin/site",{method:"PUT",data:{...settings.value,...data,...Object.fromEntries(
          accessFields.map(([key]) => [key,data[key] === "on"])
        )}}));
      },"Application access settings saved.");
    }}>
      {accessFields.map(([key,label]) => <label className="ih-inline" key={key}>
        <input type="checkbox" name={key} defaultChecked={settings.value[key]} />{label}
      </label>)}
      <Field label="Default upload visibility"><select name="defaultVisibility" defaultValue={settings.value.defaultVisibility}>
        <option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option>
      </select></Field>
      {!selfHosted && <Field label="GitHub repository URL">
        <input name="repositoryUrl" type="url" defaultValue={settings.value.repositoryUrl} maxLength={512} aria-describedby="repository-url-help" />
        <span id="repository-url-help" className="ih-muted">Adds a public link to the source and installation resources on your landing page. Leave blank to hide it.</span>
      </Field>}
      <button className={primary} disabled={mutation.busy}>Save access settings</button>
    </form>}
    <DiscordSettings />
    <details className="ih-card ih-form-card ih-user-card"><summary>Recent security activity</summary>
      {audit.value?.map((event) => <p key={event.id}>{localDate(event.created)} · {event.action}
        {event.actor ? ` · ${event.actor}` : ""}{event.subject && event.subject !== event.actor ? ` → ${event.subject}` : ""}</p>)}
      {audit.value?.length === 0 && <p>No security activity recorded yet.</p>}
    </details>
    <Status error={settings.error || audit.error || mutation.status.error} notice={mutation.status.notice} />
  </div>;
}

export function AdminOverview({ organizations = false }) {
  const resource = useResource(organizations ? "/api/admin/organizations" : "/api/admin/health");
  const information = resource.value;
  return <div className="ih-page"><h1>{organizations ? "Organization Management" : "System Health"}</h1>
    <Status error={resource.error} />
    {information && (organizations ? <section className="ih-card ih-form-card">
      {information.map((org) => <p key={org.id}>{org.name} · {org.members} members · {displayBytes(org.bytes)} · {localDate(org.created)}</p>)}
      {information.length === 0 && <p>No organizations yet.</p>}
    </section> : <section className="ih-card ih-form-card"><dl className="ih-review">
      <dt>Version</dt><dd>{information.version}</dd><dt>Edition</dt><dd>{information.edition}</dd>
      <dt>Database</dt><dd>{information.database ? "Connected" : "Unavailable"}</dd>
      <dt>Storage</dt><dd>{information.storageAvailable ? "Writable" : "Unavailable"}</dd>
      <dt>Configured</dt><dd>{information.configured ? "Yes" : "No"}</dd>
      <dt>Usage</dt><dd>{displayBytes(information.bytes)} of {information.storageLimit} MiB · {information.images} images</dd>
      <dt>Image delivery</dt><dd>{information.deliveryUrl || "Application origin"}</dd>
      <dt>Applied migrations</dt><dd>{information.migrations.join(", ")}</dd>
    </dl></section>)}
  </div>;
}
