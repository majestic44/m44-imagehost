import { ImagePlus, Laptop, Moon, Sun, X } from "lucide-react";
import { accentPattern, assetRules, defaults } from "./identity.js";

function TextField({ brand, update, name, label, placeholder, maxLength, multiline, type = "text" }) {
  const Element = multiline ? "textarea" : "input";
  return <label className="ih-field">
    <span>{label}</span>
    <Element name={name} value={brand[name]} onChange={(event) => update(name, event.target.value)}
      placeholder={placeholder} maxLength={maxLength} type={type} required={name === "name"} rows={3} />
  </label>;
}

export function AssetField({ kind, brand, files, onChange }) {
  const rule = assetRules[kind];
  const visible = Boolean(brand[kind]);
  const accept = "image/png,image/jpeg,image/webp,image/svg+xml,.svg" + (kind === "favicon" ? ",.ico" : "");
  return <div className="ih-field">
    <span>{rule.label}</span>
    <div className="ih-upload">
      <div className="ih-upload-icon" aria-hidden="true">
        {visible ? <img src={brand[kind]} alt="" /> : <ImagePlus size={20} />}
      </div>
      <div className="ih-upload-detail">
        <label className="ih-upload-label">
          <input type="file" accept={accept} aria-label={rule.label} onChange={(event) => {
            const file = event.target.files[0];
            if (file) onChange(kind, file);
            event.target.value = "";
          }} />
          <span>{visible ? "Replace file" : "Choose file"}</span>
        </label>
        <small>{files[kind]?.name || `PNG, JPG, WebP, SVG${kind === "favicon" ? ", ICO" : ""} · ${rule.mb} MB max`}</small>
      </div>
      {visible && <button type="button" className="ih-icon-button" aria-label={`Remove ${rule.label.toLowerCase()}`} onClick={() => onChange(kind, null)}><X size={16} /></button>}
    </div>
  </div>;
}

export function IdentityFields({ brand, update, files, onAsset }) {
  return <>
    <div className="ih-field-grid">
      <TextField brand={brand} update={update} name="name" label="Application name" maxLength={80} />
      <TextField brand={brand} update={update} name="tabTitle" label="Browser tab title" placeholder={brand.name} maxLength={100} />
    </div>
    <TextField brand={brand} update={update} name="description" label="Application description" maxLength={240} multiline />
    <div className="ih-field-grid">
      <AssetField kind="logo" brand={brand} files={files} onChange={onAsset} />
      <AssetField kind="favicon" brand={brand} files={files} onChange={onAsset} />
    </div>
  </>;
}

export function AppearanceFields({ brand, update }) {
  const themes = [["light", "Light", Sun], ["dark", "Dark", Moon], ["system", "System", Laptop]];
  return <>
    <div className="ih-field">
      <label htmlFor="ih-accent">Primary accent color</label>
      <div className="ih-color">
        <input type="color" aria-label="Accent color picker" value={accentPattern.test(brand.accent) ? brand.accent : defaults.accent}
          onChange={(event) => update("accent", event.target.value.toUpperCase())} />
        <input id="ih-accent" type="text" name="accent" value={brand.accent} onChange={(event) => update("accent", event.target.value)}
          maxLength={7} pattern="#[A-Fa-f0-9]{6}" required spellCheck={false} />
      </div>
    </div>
    <fieldset className="ih-field">
      <legend>Default appearance</legend>
      <div className="ih-theme-options">
        {themes.map(([value, label, Icon]) => <label key={value}>
          <input type="radio" name="theme" value={value} checked={brand.theme === value} onChange={() => update("theme", value)} />
          <span><Icon size={17} /> {label}</span>
        </label>)}
      </div>
    </fieldset>
    <TextField brand={brand} update={update} name="footerText" label="Footer text" maxLength={160} />
    <label className="ih-switch-row">
      <span><strong>Show M44 footer attribution</strong><small>Display a “Powered by M44 ImageHost” credit in the footer.</small></span>
      <input type="checkbox" role="switch" name="attribution" checked={brand.attribution} onChange={(event) => update("attribution", event.target.checked)} />
    </label>
  </>;
}

export function LoginFields({ brand, update }) {
  return <>
    <TextField brand={brand} update={update} name="loginTitle" label="Sign-in heading" placeholder="Sign in" maxLength={120} />
    <TextField brand={brand} update={update} name="loginDescription" label="Sign-in description" placeholder={brand.description} maxLength={240} multiline />
  </>;
}

export function UrlFields({ brand, update }) {
  return <>
    <TextField brand={brand} update={update} name="appUrl" label="Public application base URL" placeholder="https://host.example" maxLength={512} type="url" />
    <TextField brand={brand} update={update} name="deliveryUrl" label="Public image delivery base URL" placeholder="https://host.example/images" maxLength={512} type="url" />
  </>;
}

export function SocialFields({ brand, update, files, onAsset }) {
  return <>
    <TextField brand={brand} update={update} name="socialTitle" label="Social title" placeholder={brand.name} maxLength={120} />
    <TextField brand={brand} update={update} name="socialDescription" label="Social description" placeholder={brand.description} maxLength={240} multiline />
    <AssetField kind="socialImage" brand={brand} files={files} onChange={onAsset} />
  </>;
}
