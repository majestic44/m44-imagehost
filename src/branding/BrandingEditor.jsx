import { ArrowLeft, RotateCcw } from "lucide-react";
import { useState } from "react";
import { AppearanceFields, IdentityFields, LoginFields, SocialFields, UrlFields } from "./BrandFields.jsx";
import BrandPreview from "./BrandPreview.jsx";
import { defaults } from "./identity.js";
import useBrandDraft from "./useBrandDraft.js";

export default function BrandingEditor({ saved, onSave, backHref, designOnly = false }) {
  const [baseline, setBaseline] = useState(saved);
  const draft = useBrandDraft(baseline);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function save(event) {
    event.preventDefault();
    if (designOnly || !draft.dirty || busy) return;
    setBusy(true);
    draft.setError("");
    setStatus("");
    try {
      const next = await onSave(draft.payload, draft.files);
      setBaseline(next);
      draft.accept(next);
      setStatus("Branding changes saved.");
    } catch (error) {
      draft.setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  const clear = (action) => { action(); setStatus(""); };
  return <div className="ih-branding">
    <div className="ih-breadcrumb">
      <a href={backHref}><ArrowLeft size={15} /> Application Settings</a><span aria-hidden="true">/</span><span>Branding</span>
    </div>
    <header className="ih-branding-head">
      <div><h1>Branding</h1><p>Manage your application identity, appearance, and sharing details.</p></div>
      <button className="ih-button ih-secondary" type="button" disabled={busy} onClick={() => clear(draft.restore)}>
        <RotateCcw size={15} /> Restore {defaults.name.split(" ")[0]} defaults
      </button>
    </header>
    {designOnly && <p className="ih-design-note">Design preview. Try the controls to see how they work. The self-hosted installation saves branding changes.</p>}
    <div className="ih-editor-grid">
      <form className="ih-form" onSubmit={save}>
        <fieldset className="ih-form" disabled={busy}>
          <section className="ih-card ih-form-card">
            <div className="ih-card-head"><h2>Application identity</h2><p>Set the name and images people see when using the app.</p></div>
            <IdentityFields {...draft} />
          </section>
          <section className="ih-card ih-form-card">
            <div className="ih-card-head"><h2>Appearance</h2></div>
            <AppearanceFields {...draft} />
          </section>
          <section className="ih-card ih-form-card">
            <div className="ih-card-head"><h2>Login screen</h2></div>
            <LoginFields {...draft} />
          </section>
          <section className="ih-card ih-form-card">
            <div className="ih-card-head"><h2>Public URLs</h2></div>
            <UrlFields {...draft} />
          </section>
          <section className="ih-card ih-form-card">
            <div className="ih-card-head"><h2>Social sharing</h2></div>
            <SocialFields {...draft} />
          </section>
        </fieldset>
        <div className="ih-save-bar">
          <div>
            {draft.error && <p className="ih-error" role="alert">{draft.error}</p>}
            {status && <p className="ih-status" role="status">{status}</p>}
            {draft.dirty && !draft.error && !status && <p className="ih-muted">Unsaved changes</p>}
          </div>
          <div className="ih-actions">
            <button className="ih-button ih-secondary" type="button" disabled={!draft.dirty || busy} onClick={() => clear(draft.cancel)}>Cancel changes</button>
            <button className="ih-button ih-primary" type="submit" disabled={designOnly || !draft.dirty || busy}>{busy ? "Saving…" : "Save changes"}</button>
          </div>
        </div>
      </form>
      <BrandPreview brand={draft.brand} />
    </div>
  </div>;
}

