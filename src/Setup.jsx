import { useCallback, useEffect, useState } from "react";
import { Check, ChevronLeft } from "lucide-react";
import { api, brandingForm, route } from "./api.js";
import BrandMark from "./branding/BrandMark.jsx";
import { AppearanceFields, IdentityFields, LoginFields, UrlFields } from "./branding/BrandFields.jsx";
import BrandPreview from "./branding/BrandPreview.jsx";
import { defaults } from "./branding/identity.js";
import useBrandDraft from "./branding/useBrandDraft.js";

const sharedHosting = document.documentElement.dataset.ihEdition === "shared-hosting";
const steps = [
  ...(sharedHosting ? [["hosting", "Hosting checks"], ["database", "Database"]] : [["hosting", "Welcome"]]),
  ["identity", "Application identity"], ["administrator", "Administrator"],
  ["urls", "Public URLs"], ["storage", "Storage and limits"], ["review", "Review"],
];
const startingLimits = { uploadLimit: 10, storageLimit: 1024 };
const storageLabel = sharedHosting ? "Private hosting directory" : "Persistent filesystem volume";
const hostingChecks = {
  php: ["PHP 8.4 or later", "Select PHP 8.4 or later for this domain in your hosting control panel."],
  pdo_mysql: ["MySQL database driver", "Ask your host to enable PDO MySQL."],
  fileinfo: ["File type detection", "Ask your host to enable Fileinfo."],
  dom: ["PHP DOM extension", "Ask your host to enable DOM."],
  gd: ["GD image support", "Ask your host to enable GD."],
  png: ["PNG support", "Ask your host to enable PNG support in GD."],
  jpeg: ["JPEG support", "Ask your host to enable JPEG support in GD."],
  webp: ["WebP support", "Ask your host to enable WebP support in GD."],
  apacheRewrite: ["URL routing", "Confirm the supplied .htaccess file is present in public and the host allows its rewrite rules."],
  privateStorage: ["Writable private directory", "Give the PHP account read and write access to private outside the web root."],
  https: ["HTTPS", "Enable a certificate for this domain, then open the installer at its HTTPS address."],
  uploadCapacity: ["Upload capacity", "Increase PHP’s upload_max_filesize and post_max_size to allow at least a 1 MiB upload."],
};
const databaseFields = [
  ["host", "Database hostname", 253], ["port", "Database port"], ["database", "Database name", 64],
  ["username", "Database user", 128], ["password", "Database password", 512],
];

export function LimitFields({ limits, update, uploadMax = 20 }) {
  return <>
    <label className="ih-field">Storage provider<select defaultValue="filesystem"><option value="filesystem">{storageLabel}</option></select></label>
    <label className="ih-field">Maximum image upload (MiB)<input type="number" min="1" max={uploadMax} required value={limits.uploadLimit} onChange={(event) => update({ ...limits, uploadLimit: event.target.value })} /></label>
    <label className="ih-field">Image storage quota (MiB)<input type="number" min="20" max="1048576" required value={limits.storageLimit} onChange={(event) => update({ ...limits, storageLimit: event.target.value })} /></label>
  </>;
}

export const numericLimits = (limits) => ({
  uploadLimit: Number(limits.uploadLimit),
  storageLimit: Number(limits.storageLimit),
});

export default function Setup() {
  const draft = useBrandDraft(defaults);
  const [step, setStep] = useState(0);
  const [token, setToken] = useState("");
  const [admin, setAdmin] = useState({ email: "", password: "" });
  const [limits, setLimits] = useState(startingLimits);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [database, setDatabase] = useState({ host:"",port:3306,database:"",username:"",password:"" });
  const [preflight, setPreflight] = useState(null);
  const [preflightError, setPreflightError] = useState("");
  const [checkingHosting, setCheckingHosting] = useState(false);
  const [stage, title] = steps[step];
  const checkHosting = useCallback(async () => {
    setCheckingHosting(true);
    setPreflightError("");
    try {
      const result = await api("/api/setup/preflight");
      setPreflight(result);
      setLimits((prior) => ({ ...prior, uploadLimit: result.uploadMax > 0 ? Math.min(prior.uploadLimit, result.uploadMax) : prior.uploadLimit }));
    } catch {
      setPreflight(null);
      setPreflightError("ImageHost could not run the hosting checks. Confirm the domain serves the public folder and that .htaccess was uploaded, then check again.");
    } finally {
      setCheckingHosting(false);
    }
  }, []);
  useEffect(() => {
    if (sharedHosting) checkHosting();
  }, [checkHosting]);

  async function next(event) {
    event.preventDefault();
    setError("");
    if (stage !== "hosting" && stage !== "database" && stage !== "review") {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    try {
      if (stage === "hosting") {
        await api("/api/setup/verify", { method: "POST", token });
        setStep(1);
      } else if (stage === "database") {
        await api("/api/setup/database",{method:"POST",token,data:database});
        setStep(step + 1);
      } else {
        const data = brandingForm({ ...draft.payload, admin, limits: numericLimits(limits),
          ...(sharedHosting ? { database } : {}) }, draft.files);
        await api("/api/setup", { method: "POST", token, data });
        setToken("");
        setAdmin({ email: "", password: "" });
        window.location.replace(route("/login"));
      }
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="ih-setup">
    <header className="ih-setup-header"><BrandMark brand={draft.brand} /><div><strong>{draft.brand.name}</strong><p>Installation setup</p></div></header>
    <ol className="ih-steps" aria-label="Setup steps">
      {steps.map(([id, label], index) => <li key={id} aria-current={index === step ? "step" : undefined}>
        <span>{index < step ? <Check size={12} /> : index + 1}</span> {label}
      </li>)}
    </ol>
    <div className={`ih-setup-content ${stage === "identity" ? "ih-editor-grid" : ""}`}>
      <form className="ih-card ih-form-card" onSubmit={next}>
        <h1>{title === "Welcome" ? "Set up your installation" : title}</h1>
        {stage === "hosting" && <>
          <p className="ih-muted">{sharedHosting ? "Use START-HERE.html from the Shared Hosting ZIP to prepare your host and upload private/setup-token.txt." :
            "Enter the setup token from your server deployment to configure this installation."}</p>
          {sharedHosting && <section className="ih-form" aria-label="Hosting compatibility">
            <h2>Hosting requirements</h2>
            {checkingHosting && <p role="status">Checking your hosting configuration…</p>}
            {preflightError && <p className="ih-error" role="alert">{preflightError}</p>}
            {preflight && !checkingHosting && <>
              <ul>{Object.entries(hostingChecks).map(([id, [label, help]]) => {
                const okay = preflight.checks[id];
                return <li key={id}><strong>{label}</strong> · {okay ? "Ready" : "Needs attention"}
                  {!okay && <p className="ih-muted">{help}</p>}</li>;
              })}</ul>
              <p>Maximum configured upload · {preflight.uploadMax} MiB</p>
              {!preflight.svg && <p className="ih-muted">SVG uploads require the optional Imagick extension.</p>}
            </>}
            <button type="button" className="ih-button ih-secondary" onClick={checkHosting} disabled={checkingHosting || busy}>Check again</button>
          </section>}
          <label className="ih-field">Setup token<input type="password" required minLength={32} maxLength={512}
            value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" /></label>
        </>}
        {stage === "database" && <fieldset className="ih-form">
          <legend>MariaDB or MySQL connection</legend>
          <p className="ih-muted">Use the details for a dedicated database from your hosting control panel. In IONOS, open Hosting → Databases → Manage and select Display Details for your database.</p>
          <p className="ih-muted">This step checks the connection and whether ImageHost is already installed in the database. The database user needs permission to create and use tables when setup finishes.</p>
          {databaseFields.map(([field,label,maxLength]) => <label className="ih-field" key={field}>{label}
            <input value={database[field]} required name={field} autoComplete="off" maxLength={maxLength}
              min={field === "port" ? 1 : undefined} max={field === "port" ? 65535 : undefined}
              type={field === "password" ? "password" : field === "port" ? "number" : "text"}
              onChange={(event) => setDatabase({...database,[field]:event.target.value})} />
          </label>)}
        </fieldset>}
        {stage === "identity" && <><IdentityFields {...draft} /><AppearanceFields {...draft} /><LoginFields {...draft} /></>}
        {stage === "administrator" && <>
          <label className="ih-field">Administrator email<input type="email" value={admin.email} required maxLength={254}
            autoComplete="username" onChange={(event) => setAdmin({ ...admin, email: event.target.value })} /></label>
          <label className="ih-field">Administrator password<input type="password" value={admin.password} required minLength={12} maxLength={256}
            autoComplete="new-password" onChange={(event) => setAdmin({ ...admin, password: event.target.value })} /></label>
        </>}
        {stage === "urls" && <UrlFields {...draft} />}
        {stage === "storage" && <LimitFields limits={limits} update={setLimits} uploadMax={preflight?.uploadMax} />}
        {stage === "review" && <dl className="ih-review">
          <dt>Application</dt><dd>{draft.brand.name}</dd>
          <dt>Appearance</dt><dd>{draft.brand.theme} · {draft.brand.accent}</dd>
          <dt>Administrator</dt><dd>{admin.email}</dd>
          <dt>Application URL</dt><dd>{draft.brand.appUrl || "Current origin"}</dd>
          <dt>Image delivery URL</dt><dd>{draft.brand.deliveryUrl || "Application URL + /images"}</dd>
          <dt>Storage</dt><dd>{storageLabel}</dd>
          <dt>Image limits</dt><dd>{limits.uploadLimit} MiB per upload · {limits.storageLimit} MiB total</dd>
          {sharedHosting && <><dt>Database</dt><dd>{database.database} · {database.host}</dd></>}
        </dl>}
        {(error || draft.error) && <p className="ih-error" role="alert">{error || draft.error}</p>}
        <div className="ih-setup-actions">
          {step > 0 && <button type="button" className="ih-button ih-secondary" disabled={busy} onClick={() => { setError(""); setStep(step - 1); }}><ChevronLeft size={16} /> Back</button>}
          <button type="submit" className="ih-button ih-primary" disabled={busy || (sharedHosting && stage === "hosting" && (checkingHosting || !preflight?.ready))}>
            {busy ? "Working…" : stage === "review" ? "Complete setup" : stage === "database" ? "Test database and continue" : "Continue"}
          </button>
        </div>
      </form>
      {stage === "identity" && <BrandPreview brand={draft.brand} />}
    </div>
  </main>;
}
