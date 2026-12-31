import { useState } from "react";
import { Download } from "lucide-react";
import BrandMark from "../branding/BrandMark.jsx";
import { useBranding } from "../branding/BrandingProvider.jsx";
import { route } from "../api.js";
import { Link, Status, useResource } from "./common.jsx";

function PublicHeader({ settings }) {
  const { brand } = useBranding();
  return <header className="ih-landing-header">
    <Link className="ih-brand-link" to="/"><BrandMark brand={brand} /><strong>{brand.name}</strong></Link>
    <nav className="ih-inline" aria-label="Public navigation">
      {settings?.galleries && <Link to="/galleries">Public galleries</Link>}
      <Link to="/login">Sign in</Link>
      {settings?.registration && <Link className="ih-button ih-primary" to="/register">Register</Link>}
    </nav>
  </header>;
}

export function SoftwareNotices() {
  const { brand } = useBranding();
  const { value: notices, error } = useResource("/software-notices.json");
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const matches = notices?.filter(({ name, license }) => `${name} ${license}`.toLowerCase().includes(search));

  return <main className="ih-landing ih-notices">
    <header className="ih-landing-header">
      <Link className="ih-brand-link" to="/"><BrandMark brand={brand} /><strong>{brand.name}</strong></Link>
    </header>
    <section className="ih-page" aria-labelledby="notices-title">
      <header className="ih-notices-heading">
        <div><h1 id="notices-title">Software Notices</h1>
          <p className="ih-muted">License terms and acknowledgments for third-party software included with {brand.name}.</p></div>
        <Link className="ih-button ih-secondary" to="/software-notices.txt" download>
          <Download size={16} aria-hidden="true" /> Download plain text
        </Link>
      </header>
      {notices && <label className="ih-field ih-notices-filter">Filter by package or license
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>}
      {error && <p role="alert">The package list could not be loaded. The plain-text notices are available above.</p>}
      {!notices && !error && <p role="status">Loading software notices…</p>}
      {matches?.length === 0 && <p role="status">No packages match your filter.</p>}
      {matches?.length > 0 && <ul className="ih-notices-list">
        {matches.map(({ name, version, license, text }) => <li key={`${name}@${version}`}>
          <details className="ih-card">
            <summary><strong>{name}</strong> <span className="ih-muted">{version}{license && ` · ${license}`}</span></summary>
            {text ? <pre>{text}</pre> : <p className="ih-muted">The package did not include a separate license text.</p>}
          </details>
        </li>)}
      </ul>}
    </section>
  </main>;
}

export function Galleries() {
  const id = new URLSearchParams(window.location.search).get("id");
  const detail = useResource(id ? "/api/galleries/"+encodeURIComponent(id) : "/api/galleries");
  const settings = useResource("/api/site");
  const gallery = id ? detail.value : null;
  const cover = gallery?.images.find((image) => image.id === gallery.cover);
  return <main className="ih-landing"><PublicHeader settings={settings.value} />
    <div className="ih-page"><h1>{gallery?.name || "Public Galleries"}</h1>
      {gallery ? <><p>{gallery.description}</p>{cover && <img className="ih-collection-cover" src={route(cover.preview)} alt={cover.name} />}
        <div className="ih-gallery-grid">{gallery.images.map((image) => <a href={image.url} key={image.id}>
          <img src={route(image.preview)} alt={image.name} loading="lazy" /><span>{image.name}</span>
        </a>)}</div>{gallery.images.length === 0 && <p>This gallery has no published images.</p>}</> :
        Array.isArray(detail.value) && <div className="ih-landing-features">{detail.value.map((entry) =>
          <Link className="ih-card ih-form-card" key={entry.id} to={"/gallery?id="+entry.id}><h2>{entry.name}</h2><p>{entry.description}</p></Link>
        )}{detail.value.length === 0 && <p>No public galleries have been published.</p>}</div>}
      <Status error={detail.error} />
    </div>
  </main>;
}
