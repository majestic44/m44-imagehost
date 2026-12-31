import { useEffect, useState } from "react";
import { Check, ChevronLeft } from "lucide-react";
import { api, brandingForm, route } from "./api.js";
import BrandMark from "./branding/BrandMark.jsx";
import { AppearanceFields, IdentityFields, LoginFields, UrlFields } from "./branding/BrandFields.jsx";
import BrandPreview from "./branding/BrandPreview.jsx";
import { defaults } from "./branding/identity.js";
import useBrandDraft from "./branding/useBrandDraft.js";

const steps = ["Welcome", "Application identity", "Administrator", "Public URLs", "Storage and limits", "Review"];
const startingLimits = { uploadLimit: 10, storageLimit: 1024 };
const sharedHosting = document.documentElement.dataset.ihEdition === "shared-hosting";

export function LimitFields({ limits, update, uploadMax = 20 }) {
  return <>
    <label className="ih-field">Storage provider<select defaultValue="filesystem"><option value="filesystem">Persistent filesystem volume</option></select></label>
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
  useEffect(() => {
    if (sharedHosting) api("/api/setup/preflight").then((result) => {
      setPreflight(result);
      setLimits((prior) => ({ ...prior, uploadLimit:Math.min(prior.uploadLimit,result.uploadMax) }));
    }).catch((failure) => setError(failure.message));
  }, []);

  async function next(event) {
    event.preventDefault();
    setError("");
    if (step > 0 && step < steps.length - 1 && !(sharedHosting && step === 4)) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    try {
      if (step === 0) {
        await api("/api/setup/verify", { method: "POST", token });
        setStep(1);
      } else if (sharedHosting && step === 4) {
        await api("/api/setup/database",{method:"POST",token,data:database});
        setStep(5);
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
      {steps.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined}>
        <span>{index < step ? <Check size={12} /> : index + 1}</span> {label}
      </li>)}
    </ol>
    <div className={`ih-setup-content ${step === 1 ? "ih-editor-grid" : ""}`}>
      <form className="ih-card ih-form-card" onSubmit={next}>
        <h1>{step === 0 ? "Set up your installation" : steps[step]}</h1>
        {step === 0 && <>
          <p className="ih-muted">Enter the setup token from your server deployment to configure this installation.</p>
          {sharedHosting && preflight && <section aria-label="Hosting compatibility">
            <h2>Hosting requirements</h2>
            <ul>{Object.entries(preflight.checks).map(([name, okay]) => <li key={name}>{name} · {okay ? "Ready" : "Required"}</li>)}</ul>
            <p>Maximum configured upload · {preflight.uploadMax} MiB</p>
            {!preflight.svg && <p className="ih-muted">SVG uploads require Imagick. PNG, JPEG, and WebP are available through GD.</p>}
          </section>}
          <label className="ih-field">Setup token<input type="password" required minLength={32} maxLength={512}
            value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" /></label>
        </>}
        {step === 1 && <><IdentityFields {...draft} /><AppearanceFields {...draft} /><LoginFields {...draft} /></>}
        {step === 2 && <>
          <label className="ih-field">Administrator email<input type="email" value={admin.email} required maxLength={254}
            autoComplete="username" onChange={(event) => setAdmin({ ...admin, email: event.target.value })} /></label>
          <label className="ih-field">Administrator password<input type="password" value={admin.password} required minLength={12} maxLength={256}
            autoComplete="new-password" onChange={(event) => setAdmin({ ...admin, password: event.target.value })} /></label>
        </>}
        {step === 3 && <UrlFields {...draft} />}
        {step === 4 && <><LimitFields limits={limits} update={setLimits} uploadMax={preflight?.uploadMax} />
          {sharedHosting && <fieldset className="ih-form"><legend>MariaDB or MySQL connection</legend>
            {[["host","Database hostname"],["port","Database port"],["database","Database name"],["username","Database user"],["password","Database password"]]
              .map(([field,label]) => <label className="ih-field" key={field}>{label}<input value={database[field]} required
                name={field} autoComplete="off" type={field === "password" ? "password" : field === "port" ? "number" : "text"}
                onChange={(event) => setDatabase({...database,[field]:event.target.value})} /></label>)}
          </fieldset>}
        </>}
        {step === 5 && <dl className="ih-review">
          <dt>Application</dt><dd>{draft.brand.name}</dd>
          <dt>Appearance</dt><dd>{draft.brand.theme} · {draft.brand.accent}</dd>
          <dt>Administrator</dt><dd>{admin.email}</dd>
          <dt>Application URL</dt><dd>{draft.brand.appUrl || "Current origin"}</dd>
          <dt>Image delivery URL</dt><dd>{draft.brand.deliveryUrl || "Application URL + /images"}</dd>
          <dt>Storage</dt><dd>Persistent filesystem volume</dd>
          <dt>Image limits</dt><dd>{limits.uploadLimit} MiB per upload · {limits.storageLimit} MiB total</dd>
          {sharedHosting && <><dt>Database</dt><dd>{database.database} · {database.host}</dd></>}
        </dl>}
        {(error || draft.error) && <p className="ih-error" role="alert">{error || draft.error}</p>}
        <div className="ih-setup-actions">
          {step > 0 && <button type="button" className="ih-button ih-secondary" disabled={busy} onClick={() => { setError(""); setStep(step - 1); }}><ChevronLeft size={16} /> Back</button>}
          <button type="submit" className="ih-button ih-primary" disabled={busy || (sharedHosting && step === 0 && !preflight?.ready)}>
            {busy ? "Working…" : step === 5 ? "Complete setup" : sharedHosting && step === 4 ? "Test database and continue" : "Continue"}
          </button>
        </div>
      </form>
      {step === 1 && <BrandPreview brand={draft.brand} />}
    </div>
  </main>;
}
