import { useState } from "react";
import { api, route } from "../api.js";
import { useBranding } from "../branding/BrandingProvider.jsx";
import { DiscordAccount } from "./Discord.jsx";
import { displayBytes, externalLink, Field, imageForm, Link, localDate, Status, useMutation, useResource } from "./common.jsx";

const readForm = (event) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
};
const primary = "ih-button ih-primary";
const secondary = "ih-button ih-secondary";

export function ActivateAccount() {
  const mutation = useMutation();
  const code = new URLSearchParams(window.location.hash.slice(1)).get("code") || "";
  return <main className="ih-public-frame">
    <form className="ih-card ih-form-card ih-auth" onSubmit={(event) => {
      const data = readForm(event);
      mutation.run(async () => {
        await api("/api/account/activate",{method:"POST",data});
        window.location.replace(route("/login"));
      });
    }}>
      <h1>Set your password</h1>
      <Field label="Invitation or recovery code" name="code" required defaultValue={code} pattern="[a-f0-9]{64}" />
      <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={256} />
      <Status {...mutation.status} />
      <button className={primary} disabled={mutation.busy}>Set password</button>
      <Link to="/login">Back to sign in</Link>
    </form>
  </main>;
}

export function ProfilePage({ settings }) {
  const profile = useResource("/api/account");
  const sessions = useResource(settings ? "/api/account/sessions" : null);
  const mutation = useMutation();
  const { setAppearance } = useBranding();
  const [avatarVersion, bump] = useState(0);
  const user = profile.value;
  if (!user) return <Status error={profile.error} notice={!profile.error ? "Loading account…" : ""} />;
  if (!settings) return <div className="ih-page">
    <h1>My Profile</h1>
    <form className="ih-card ih-form-card" onSubmit={(event) => {
      const data = readForm(event);
      mutation.run(async () => {
        const appearance = data.appearance || null;
        await api("/api/account",{method:"PATCH",data:{...data,appearance}});
        setAppearance(appearance);
        await profile.reload();
      },"Profile saved.");
    }}>
      {user.hasAvatar ? <img className="ih-avatar" src={route("/api/account/avatar?v="+avatarVersion)} alt="" /> : null}
      <Field label="Profile photo"><input type="file" accept="image/png,image/jpeg,image/webp" disabled={mutation.busy} onChange={(event) => {
        const file = event.target.files[0];
        event.target.value = "";
        if (file) mutation.run(async () => {
          await api("/api/account/avatar",{method:"POST",data:imageForm(file)});
          bump((version) => version+1);
          await profile.reload();
        },"Profile photo updated.");
      }} /></Field>
      {user.hasAvatar ? <button type="button" className={secondary} disabled={mutation.busy} onClick={() =>
        mutation.run(async () => { await api("/api/account/avatar",{method:"DELETE"}); await profile.reload(); },"Profile photo removed.")}>Remove photo</button> : null}
      <Field label="Display name" name="displayName" defaultValue={user.displayName} maxLength={80} />
      <Field label="Biography"><textarea name="biography" defaultValue={user.biography} maxLength={500} /></Field>
      <Field label="Appearance"><select id="appearance" name="appearance" defaultValue={user.appearance || ""}>
        <option value="">Use application default</option><option value="light">Light</option><option value="dark">Dark</option><option value="system">System</option>
      </select></Field>
      <Status {...mutation.status} />
      <button className={primary} disabled={mutation.busy}>Save profile</button>
    </form>
    <section className="ih-card ih-form-card"><h2>Account overview</h2>
      <p>{user.email}</p><p>{displayBytes(user.bytes)} used{user.quota ? ` of ${user.quota} MiB` : ""}</p>
      <Link to="/account">Manage email, password and sessions</Link>
      {user.organizations.map((org) => <Link key={org.id} to={"/organizations?org="+org.id}>{org.name} · {org.role}</Link>)}
    </section>
  </div>;
  return <div className="ih-page"><h1>Account Settings</h1>
    <form className="ih-card ih-form-card" onSubmit={(event) => {
      const { currentPassword, email, password } = readForm(event);
      mutation.run(async () => {
        await api("/api/account/credentials",{method:"PUT",data:{currentPassword,email:email || undefined,password:password || undefined}});
        window.location.replace(route("/login"));
      });
    }}>
      <h2>Sign-in credentials</h2><p>{user.email}</p>
      <Field label="New email" name="email" type="email" autoComplete="off" />
      <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={256} />
      <Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required maxLength={256} />
      <button className={primary} disabled={mutation.busy}>Update credentials and sign out</button>
    </form>
    <DiscordAccount />
    <section className="ih-card ih-form-card"><h2>Active sessions</h2>
      <Status error={sessions.error} />
      {sessions.value?.map((session) => <div className="ih-inline" key={session.id}>
        <span>{session.current ? "This session" : "Other session"} · Expires {localDate(session.expires)}</span>
        <button type="button" className={secondary} disabled={mutation.busy} onClick={() => mutation.run(async () => {
          await api("/api/account/sessions/"+session.id,{method:"DELETE"});
          if (session.current) window.location.replace(route("/login"));
          else await sessions.reload();
        },"Session revoked.")}>Revoke</button>
      </div>)}
    </section>
    <section className="ih-card ih-form-card"><h2>Account deletion</h2>
      {user.deletionRequested ? <p>Requested {localDate(user.deletionRequested)}</p> :
        <button className={secondary} disabled={mutation.busy} onClick={() => {
          if (window.confirm("Request that an administrator review removal of your account?")) mutation.run(async () => {
            await api("/api/account/deletion-request",{method:"POST"}); await profile.reload();
          },"Deletion requested.");
        }}>Request account deletion</button>}
    </section>
    <Status {...mutation.status} />
  </div>;
}

function UserCard({ user, reload }) {
  const [code, setCode] = useState("");
  const [showOrganizations, show] = useState(false);
  const memberships = useResource(showOrganizations ? `/api/admin/users/${user.id}/organizations` : null);
  const mutation = useMutation();
  const base = "/api/admin/users/"+user.id;
  return <details className="ih-card ih-form-card ih-user-card">
    <summary>{user.displayName || user.email} · {user.role === "admin" ? "Administrator" : "User"} · {user.status}</summary>
    <p>{user.email} · {user.imageCount} images · {displayBytes(user.bytes)}</p>
    <p>Created {localDate(user.created)} · Last sign-in {localDate(user.lastActive)}</p>
    {user.deletionRequested ? <p>Deletion requested {localDate(user.deletionRequested)}</p> : null}
    <form className="ih-form" onSubmit={(event) => {
      const data = readForm(event);
      mutation.run(async () => {
        await api(base,{method:"PATCH",data:{ role:data.role, status:data.status || undefined, quota:data.quota ? Number(data.quota) : null }});
        await reload();
      },"Account saved.");
    }}>
      <div className="ih-field-grid">
        <Field label="Role"><select name="role" defaultValue={user.role}><option value="member">User</option><option value="admin">Administrator</option></select></Field>
        <Field label="Status"><select name="status" defaultValue={user.status === "invited" ? "" : user.status}>
          {user.status === "invited" ? <option value="">Awaiting invitation</option> : <option value="active">Active</option>}
          <option value="suspended">Suspended</option>
        </select></Field>
        <Field label="Personal quota (MiB)" name="quota" type="number" min={1} max={1048576} defaultValue={user.quota ?? ""} />
      </div>
      <div className="ih-inline"><button className={primary} disabled={mutation.busy}>Save account</button>
        <button type="button" className={secondary} disabled={mutation.busy} onClick={() =>
          mutation.run(async () => setCode((await api(base+"/recovery",{method:"POST"})).code),"Single-use link created.")}>Create recovery link</button>
        <button type="button" className={secondary} disabled={mutation.busy} onClick={() => mutation.run(() =>
          api(base+"/sessions",{method:"DELETE"}),"All sessions revoked.")}>Revoke all sessions</button>
        <button type="button" className={secondary} onClick={() => show(!showOrganizations)}>Organizations</button>
        <button type="button" className={secondary} disabled={mutation.busy} onClick={() => {
          if (window.confirm("Permanently delete this account? Accounts that own content must be suspended or cleared first.")) mutation.run(async () => {
            await api(base,{method:"DELETE"}); await reload();
          },"Account deleted.");
        }}>Delete account</button>
      </div>
    </form>
    {code ? <Field label="Single-use recovery link" readOnly value={externalLink(route("/activate#code="+code))} /> : null}
    {showOrganizations && <ul>{memberships.value?.map((org) => <li key={org.id}>{org.name} · {org.role}</li>)}</ul>}
    <Status error={memberships.error || mutation.status.error} notice={mutation.status.notice} />
  </details>;
}

export function AdminUsers() {
  const [query, search] = useState("");
  const [filter, setFilter] = useState("all");
  const [offset, page] = useState(0);
  const [invite, setInvite] = useState("");
  const resource = useResource(`/api/admin/users?q=${encodeURIComponent(query)}&status=${filter}&offset=${offset}`);
  const mutation = useMutation();
  return <div className="ih-page"><h1>User Management</h1>
    <form className="ih-card ih-form-card" onSubmit={(event) => {
      const { password, ...details } = readForm(event);
      const form = event.currentTarget;
      mutation.run(async () => {
        const result = await api("/api/admin/users",{method:"POST",data:{...details,password:password || undefined}});
        setInvite(result.code || "");
        form.reset();
        await resource.reload();
      },"Account created.");
    }}>
      <h2>Create or invite a user</h2>
      <div className="ih-field-grid"><Field label="Email" name="email" type="email" required /><Field label="Display name" name="name" maxLength={80} />
        <Field label="Application role"><select name="role"><option value="member">User</option><option value="admin">Administrator</option></select></Field>
        <Field label="Temporary password (optional)" name="password" type="password" minLength={12} maxLength={256} autoComplete="new-password" />
      </div>
      <p className="ih-muted">Leave the password blank to generate a one-time invitation link.</p>
      <button className={primary} disabled={mutation.busy}>Create account</button>
      {invite ? <Field label="Invitation link" readOnly value={externalLink(route("/activate#code="+invite))} /> : null}
      <Status {...mutation.status} />
    </form>
    <div className="ih-field-grid">
      <Field label="Search users" type="search" value={query} maxLength={100} onChange={(event) => {search(event.target.value); page(0);}} />
      <Field label="Filter by status"><select value={filter} onChange={(event) => {setFilter(event.target.value); page(0);}}>
        <option value="all">All</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="invited">Invited</option>
      </select></Field>
    </div>
    <Status error={resource.error} />
    {resource.value?.slice(0,50).map((user) => <UserCard key={user.id+user.status} user={user} reload={resource.reload} />)}
    <div className="ih-inline">
      {offset > 0 && <button className={secondary} onClick={() => page(offset - 50)}>Previous users</button>}
      {resource.value?.length > 50 && <button className={secondary} onClick={() => page(offset + 50)}>Next users</button>}
    </div>
  </div>;
}
