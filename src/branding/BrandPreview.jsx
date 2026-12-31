import { FolderOpen, Image, LayoutDashboard, Monitor, Smartphone } from "lucide-react";
import { useState } from "react";
import BrandMark from "./BrandMark.jsx";
import { accentStyle, defaults, iconUrl, pageTitle } from "./identity.js";
import { route } from "../api.js";

export default function BrandPreview({ brand }) {
  const [screen, setScreen] = useState("Dashboard");
  const [orientation, setOrientation] = useState("Landscape");
  const icon = iconUrl(brand);

  return <aside className="ih-card ih-preview">
    <div className="ih-card-head">
      <h2>Live preview</h2>
      <p>See how your branding appears across the app.</p>
    </div>
    <div className="ih-preview-control">
      <div className="ih-segment" aria-label="Preview screen" role="group">
        {["Dashboard", "Sign-in"].map((value) => <button key={value} type="button" aria-pressed={screen === value} onClick={() => setScreen(value)}>{value}</button>)}
      </div>
      <div className="ih-segment" aria-label="Preview orientation" role="group">
        {[["Landscape", Monitor], ["Portrait", Smartphone]].map(([value, Icon]) => <button key={value} type="button" aria-label={value} title={value} aria-pressed={orientation === value} onClick={() => setOrientation(value)}><Icon size={16} /></button>)}
      </div>
    </div>
    <div className="ih-preview-stage">
      <div className={`ih-mini ih-mini-${orientation.toLowerCase()}`} data-ih-theme={brand.theme} style={accentStyle(brand.accent)}>
        <div className="ih-mini-browser">
          <span className="ih-window-dots" aria-hidden="true"><i /><i /><i /></span>
          <span className="ih-mini-tab"><img src={route(icon)} alt="" /> {pageTitle(brand)}</span>
        </div>
        {screen === "Dashboard" ? <div className="ih-mini-dashboard">
          <div className="ih-mini-rail">
            <div className="ih-mini-brand"><BrandMark brand={brand} /><strong>{brand.name}</strong></div>
            <div className="ih-mini-active"><LayoutDashboard size={12} />Dashboard</div>
            <div><FolderOpen size={12} />Image Library</div>
          </div>
          <div className="ih-mini-main">
            <strong>Dashboard</strong>
            <p>{brand.description}</p>
            <span className="ih-mini-action">Upload image</span>
            <div className="ih-mini-images" aria-hidden="true"><Image /><Image /><Image /></div>
          </div>
        </div> : <div className="ih-mini-login">
          <div className="ih-mini-brand"><BrandMark brand={brand} /><strong>{brand.name}</strong></div>
          <strong>{brand.loginTitle || "Sign in"}</strong>
          <p>{brand.loginDescription || brand.description}</p>
          <span className="ih-mini-action">Sign in</span>
        </div>}
        {brand.attribution && <div className="ih-mini-footer">Powered by {defaults.name}</div>}
        {brand.footerText && <div className="ih-mini-footer">{brand.footerText}</div>}
      </div>
    </div>
  </aside>;
}

