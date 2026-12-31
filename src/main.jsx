import { Component, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUpRight, Building2, ChevronDown, FolderOpen, GalleryHorizontal, HardDrive, Image, LayoutDashboard,
  Layers, LogOut, Palette, PanelLeft, Settings, ShieldCheck, UserRound, Users } from "lucide-react";
import { api, basePath, brandingForm, route } from "./api.js";
import BrandMark from "./branding/BrandMark.jsx";
import BrandingEditor from "./branding/BrandingEditor.jsx";
import BrandingProvider, { useBranding } from "./branding/BrandingProvider.jsx";
import { defaults } from "./branding/identity.js";
import { pages } from "./branding/pages.js";
import Setup, { LimitFields, numericLimits } from "./Setup.jsx";
import "./branding/branding.css";
import "./styles.css";
import Studio from "./studio/Studio.jsx";
import { createStudioLibrary, studioLibrary } from "./studio/library.js";
import Library from "./workspace/Library.jsx";
import { ActivateAccount, AdminUsers, ProfilePage } from "./workspace/Accounts.jsx";
import { AdminOverview, Collections, Organizations, SecuritySettings, Shared } from "./workspace/Collaboration.jsx";
import { Demo, Galleries, Landing, SoftwareNotices } from "./workspace/Public.jsx";
import { DiscordSignIn } from "./workspace/Discord.jsx";
import { Link, useResource } from "./workspace/common.jsx";

const path = window.location.pathname.slice(basePath.length) || "/";
const parameters = new URLSearchParams(window.location.search);
const initialImage = parameters.get("image");
const scopedStudio = parameters.has("org") ? createStudioLibrary(parameters.get("org")) : studioLibrary;
const createScreenArchive = async (...args) => (await import("./studio/archive.js")).screenArchive(...args);
const formattedPage = Object.hasOwn(pages, path) ? pages[path] : "Page not found";
const settingsPath = "/admin/application-settings";
const brandingPath = settingsPath + "/branding";

function Footer() {
  const { brand } = useBranding();
  return <footer className="ih-footer">
    {brand.attribution && <span>Powered by {defaults.name}</span>}
    {brand.footerText && <span>{brand.footerText}</span>}
    <Link to="/software-notices">Software Notices</Link>
  </footer>;
}

function AuthPage({ register }) {
  const { brand } = useBranding();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      await api(register ? "/api/register" : "/api/session", { method: "POST", data: fields });
      window.location.replace(route("/dashboard"));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="ih-public-frame">
    <main className="ih-auth ih-card ih-form-card">
      <Link className="ih-brand-link" to="/"><BrandMark brand={brand} /> <strong>{brand.name}</strong></Link>
      <div><h1>{register ? "Create account" : brand.loginTitle || "Sign in"}</h1>
        <p className="ih-muted">{register ? "Start with your own image library and choose who can see each image." :
          brand.loginDescription || brand.description}</p></div>
      <form className="ih-form" onSubmit={submit}>
        <label className="ih-field">Email<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
        <label className="ih-field">Password<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"}
          required minLength={register ? 12 : undefined} maxLength={256} /></label>
        {register && <p className="ih-muted">Use at least 12 characters.</p>}
        {error && <p className="ih-error" role="alert">{error}</p>}
        <button className="ih-button ih-primary" disabled={busy}>{register ? "Create account" : "Sign in"}</button>
      </form>
      <DiscordSignIn />
      {document.documentElement.dataset.ihRegistration !== "closed" &&
        <Link to={register ? "/login" : "/register"}>{register ? "Already have an account? Sign in" : "Create an account"}</Link>}
    </main>
    <Footer />
  </div>;
}

function PublicPage({ missing = false, error = false }) {
  const { brand } = useBranding();
  return <div className="ih-public-frame">
    <main className="ih-auth ih-card ih-form-card">
      <Link className="ih-brand-link" to="/"><BrandMark brand={brand} /> <strong>{brand.name}</strong></Link>
      <h1>{error ? "Something went wrong" : missing ? "Page not found" : brand.name}</h1>
      <p className="ih-muted">{error ? "Reload the page and try again." : missing ? "The requested page could not be found." : brand.description}</p>
      <div className="ih-home-actions">
        {error ? <button className="ih-button ih-primary" onClick={() => window.location.reload()}>Reload page</button> :
          missing ? <Link className="ih-button ih-primary" to="/">Return home</Link> :
          <><Link className="ih-button ih-primary" to="/dashboard">Open dashboard <ArrowUpRight size={15} /></Link><Link className="ih-button ih-secondary" to="/login">Sign in</Link></>}
      </div>
    </main>
    <Footer />
  </div>;
}

class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <PublicPage error /> : this.props.children; }
}

function Shell({ user, children }) {
  const { brand } = useBranding();
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(() => !window.matchMedia("(max-width: 680px)").matches);
  const site = useResource("/api/site");
  const workspaceLinks = [
    ["/dashboard", LayoutDashboard], ["/library", Image, "My Library"], ["/image-studio", Palette],
    ["/multi-screen-studio", Layers], ["/collections", FolderOpen], ["/shared", Users],
    ...(site.value?.galleries ? [["/galleries", GalleryHorizontal]] : []),
    ["/organizations", Building2],
  ];
  const accountLinks = [["/profile", UserRound], ["/account", Settings]];
  const adminLinks = [
    ["/admin/users", Users], ["/admin/storage", HardDrive, "Storage"], [brandingPath, Palette], ["/admin/security", ShieldCheck],
  ];
  const accountName = user.displayName || user.email;
  const accountInitial = Array.from(accountName.trim())[0]?.toUpperCase() ?? "?";
  function navItems(links) {
    return links.map(([href, Icon, label = pages[href]]) => <Link to={href} key={href} title={label}
      aria-current={path === href ? "page" : undefined}><Icon size={17} aria-hidden="true" /><span>{label}</span></Link>);
  }
  async function logout() {
    try {
      await api("/api/session", { method: "DELETE" });
      window.location.replace(route("/login"));
    } catch (failure) {
      setError(failure.message);
    }
  }
  return <div className={`ih-shell${expanded ? "" : " ih-shell-collapsed"}`}>
    <header className="ih-workspace-header">
      <div className="ih-workspace-identity">
        <Link className="ih-brand-link" to="/dashboard"><BrandMark brand={brand} /><strong>{brand.name}</strong></Link>
        <button type="button" className="ih-button ih-secondary ih-sidebar-toggle" aria-controls="ih-workspace-sidebar" aria-expanded={expanded}
          aria-label={expanded ? "Collapse sidebar" : "Expand sidebar"} onClick={() => setExpanded(!expanded)}><PanelLeft size={18} /></button>
      </div>
      <details className="ih-profile-menu">
        <summary aria-label="Account menu" title={accountName}><span className="ih-profile-initial" aria-hidden="true">{accountInitial}</span><ChevronDown size={14} aria-hidden="true" /></summary>
        <div>
          <strong className="ih-profile-name">{accountName}</strong>
          <Link to="/profile">My Profile</Link><Link to="/account">Account Settings</Link><Link to="/profile#appearance">Appearance</Link>
          <button className="ih-button ih-secondary" onClick={logout}><LogOut size={15} /> Sign out</button>
          {error && <p className="ih-error" role="alert">{error}</p>}
        </div>
      </details>
    </header>
    <aside className="ih-sidebar" id="ih-workspace-sidebar">
      <nav className="ih-sidebar-group" aria-label="Main navigation"><p className="ih-sidebar-label">Workspace</p>
        {navItems(workspaceLinks)}
      </nav>
      <nav className="ih-sidebar-group" aria-label="Account"><p className="ih-sidebar-label">Account</p>
        {navItems(accountLinks)}
      </nav>
      {user.role === "admin" && <nav className="ih-sidebar-group" aria-label="Administration">
        <p className="ih-sidebar-label"><Link className="ih-sidebar-overview" to="/admin" title="Administration overview"
          aria-current={path === "/admin" ? "page" : undefined}><ShieldCheck size={17} aria-hidden="true" /><span>Administration</span></Link></p>
        {navItems(adminLinks)}
      </nav>}
    </aside>
    <div className="ih-workspace"><main className="ih-workspace-main" id="workspace-main">{children}</main><Footer /></div>
  </div>;
}

function SettingsPage({ application, storage = false }) {
  const [limits, setLimits] = useState(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (application || storage) api("/api/admin/storage").then(setLimits).catch((failure) => setError(failure.message));
  }, [application, storage]);

  async function submit(event) {
    event.preventDefault();
    setStatus("");
    setError("");
    try {
      setLimits(await api("/api/admin/storage", { method: "PUT", data: numericLimits(limits) }));
      setStatus("Storage limits saved.");
    } catch (failure) {
      setError(failure.message);
    }
  }

  return <div className="ih-page">
    {(application || storage) && <Link to="/admin">Administration</Link>}
    <h1>{storage ? "Storage Management" : application ? "Application Settings" : "Administration"}</h1>
    {!storage && <Link className="ih-card ih-form-card ih-setting-link" to={application ? brandingPath : settingsPath}>
      <strong>{application ? "Branding" : "Application Settings"}</strong><ArrowUpRight size={18} />
    </Link>}
    {!application && !storage && <div className="ih-admin-overview">
      {["/admin/users", "/admin/organizations", "/admin/storage", "/admin/security", "/admin/health"].map((href) =>
        <Link className="ih-card ih-form-card ih-setting-link" to={href} key={href}><strong>{pages[href]}</strong><ArrowUpRight size={16} /></Link>)}
    </div>}
    {limits && <form className="ih-card ih-form-card" onSubmit={submit}>
      <h2>Storage and limits</h2><LimitFields limits={limits} update={setLimits} />
      <button className="ih-button ih-primary">Save storage limits</button>
      {status && <p role="status">{status}</p>}
    </form>}
    {error && <p className="ih-error" role="alert">{error}</p>}
  </div>;
}

function BrandingPage() {
  const { setBrand } = useBranding();
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { api("/api/admin/branding").then(setSettings).catch((failure) => setError(failure.message)); }, []);
  async function save(payload, files) {
    const data = brandingForm({ ...payload, revision: settings.revision }, files);
    const next = await api("/api/admin/branding", { method: "PUT", data });
    setSettings(next);
    setBrand(next.branding);
    return next.branding;
  }
  if (error) return <p role="alert" className="ih-error">{error}</p>;
  if (!settings) return <p role="status">Loading branding settings…</p>;
  return <BrandingEditor saved={settings.branding} backHref={route(settingsPath)} onSave={save} />;
}

function Dashboard() {
  const [session, setSession] = useState(null);
  const [failed, setFailed] = useState(false);
  const { setAppearance } = useBranding();
  useEffect(() => {
    api("/api/session").then(({ user }) => {
      if (!user) window.location.replace(route("/login"));
      else { setSession(user); setAppearance(user.appearance); }
    }).catch(() => setFailed(true));
  }, []);
  if (failed) return <PublicPage error />;
  if (!session) return <p className="ih-loading" role="status">Loading your workspace…</p>;

  let content;
  if (path.startsWith("/admin") && session.role !== "admin") {
    content = <div className="ih-page"><h1>Access denied</h1><p>Administrator access is required.</p></div>;
  } else if (path === brandingPath) content = <BrandingPage />;
  else if (path === "/admin" || path === settingsPath) content = <SettingsPage application={path === settingsPath} />;
  else if (path === "/admin/storage") content = <SettingsPage storage />;
  else if (path === "/admin/users") content = <AdminUsers />;
  else if (path === "/admin/organizations") content = <AdminOverview organizations />;
  else if (path === "/admin/health") content = <AdminOverview />;
  else if (path === "/admin/security") content = <SecuritySettings />;
  else if (path === "/profile" || path === "/account") content = <ProfilePage settings={path === "/account"} />;
  else if (path === "/collections") content = <Collections />;
  else if (path === "/shared") content = <Shared />;
  else if (path === "/organizations") content = <Organizations />;
  else if (path === "/dashboard" || path === "/library") content = <Library dashboard={path === "/dashboard"} />;
  else if (path === "/image-studio") content = <Studio mode="image" library={scopedStudio} initialId={initialImage} />;
  else if (path === "/multi-screen-studio") content = <Studio mode="screens" library={scopedStudio} initialId={initialImage} createArchive={createScreenArchive} />;
  return <Shell user={session}>{content}</Shell>;
}

function App() {
  if (path === "/setup") return <><Setup /><Footer /></>;
  if (path === "/login" || path === "/register") return <AuthPage register={path === "/register"} />;
  if (path === "/activate") return <><ActivateAccount /><Footer /></>;
  if (path === "/") return <><Landing /><Footer /></>;
  if (path === "/demo") return <><Demo /><Footer /></>;
  if (path === "/software-notices") return <><SoftwareNotices /><Footer /></>;
  if (path === "/gallery" || path === "/galleries") return <><Galleries /><Footer /></>;
  if (!Object.hasOwn(pages, path)) return <PublicPage missing />;
  return <Dashboard />;
}

const initial = document.getElementById("imagehost-branding")?.textContent;
createRoot(document.getElementById("root")).render(
  <BrandingProvider page={formattedPage} initial={initial ? JSON.parse(initial) : defaults}>
    <ErrorBoundary><App /></ErrorBoundary>
  </BrandingProvider>,
);
