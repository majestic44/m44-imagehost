import { useMemo, useRef, useState } from "react";
import { ArrowUpRight, Download, GalleryHorizontal, Image, PanelsTopLeft, Users } from "lucide-react";
import BrandMark from "../branding/BrandMark.jsx";
import BrandPreview from "../branding/BrandPreview.jsx";
import { useBranding } from "../branding/BrandingProvider.jsx";
import Studio from "../studio/Studio.jsx";
import { route } from "../api.js";
import { Field, Link, Status, useResource } from "./common.jsx";

const samples = [
  { id:"landscape", name:"Evening ridge.png", url:"/demo-assets/landscape.png", collection:"Landscapes", visibility:"Public" },
  { id:"portrait", name:"Observatory.png", url:"/demo-assets/portrait.png", collection:"Orientation studies", visibility:"Unlisted" },
  { id:"square", name:"Blue horizon.png", url:"/demo-assets/square.png", collection:"Orientation studies", visibility:"Private" },
];
const features = [
  [Image,"Reliable direct URLs","Share image links with websites, games, and in-world screens."],
  [PanelsTopLeft,"Two studios, one library","Crop, rotate, and export images or split one across landscape and portrait displays."],
  [Users,"Work together","Organize private libraries, share with members, and collaborate in organization workspaces."],
  [GalleryHorizontal,"Publish a gallery","Group images into collections and choose which ones visitors can see."],
];

function PublicHeader({ settings, showRepository }) {
  const { brand } = useBranding();
  return <header className="ih-landing-header">
    <Link className="ih-brand-link" to="/"><BrandMark brand={brand} /><strong>{brand.name}</strong></Link>
    <nav className="ih-inline" aria-label="Public navigation">
      {settings?.galleries && <Link to="/galleries">Public galleries</Link>}
      {settings?.demo && <Link to="/demo">Demo</Link>}
      {showRepository && settings?.repositoryUrl && <a href={settings.repositoryUrl}>GitHub</a>}
      <Link to="/login">Sign in</Link>
      {settings?.registration && <Link className="ih-button ih-primary" to="/register">Register</Link>}
    </nav>
  </header>;
}

export function Landing() {
  const { brand } = useBranding();
  const site = useResource("/api/site");
  const settings = site.value;
  return <main className="ih-landing">
    <PublicHeader settings={settings} showRepository />
    <section className="ih-landing-hero"><div className="ih-page">
      <h1>Image hosting, simplified.</h1>
      <p className="ih-landing-lede">{brand.description}</p>
      <p>Organize your library, edit images, and share direct links for websites, games, and multi-screen displays.</p>
      <div className="ih-inline ih-landing-actions">
        {settings?.registration && <Link className="ih-button ih-primary" to="/register">Create an account <ArrowUpRight size={15} /></Link>}
        {settings && !settings.registration && <Link className="ih-button ih-primary" to="/activate">Use an invitation <ArrowUpRight size={15} /></Link>}
        <Link className="ih-button ih-secondary" to="/login">Sign in</Link>
        {settings?.demo && <Link className="ih-button ih-secondary" to="/demo">Try the demo</Link>}
      </div>
    </div><div className="ih-landing-art" aria-label="Landscape, portrait, and square image hosting examples">
      <img className="ih-landing-landscape" src={route(samples[0].url)} alt="Blue mountain ridges across a landscape frame" width="960" height="560" />
      <img className="ih-landing-portrait" src={route(samples[1].url)} alt="A mountain and moon in a portrait frame" width="420" height="630" />
      <img className="ih-landing-square" src={route(samples[2].url)} alt="A blue horizon in a square frame" width="520" height="520" />
    </div></section>
    <section className="ih-landing-features" aria-label="Image hosting features">
      {features.map(([Icon,title,description]) => <article className="ih-card ih-form-card" key={title}>
        <Icon size={22} /><h2>{title}</h2><p>{description}</p>
      </article>)}
    </section>
    <section className="ih-card ih-form-card ih-landing-install">
      <div><h2>Run it on your own infrastructure</h2>
        <p>Deploy on Docker Desktop, a Linux server, or a VPS with your own storage and branding.</p></div>
      <div className="ih-inline"><Link className="ih-button ih-secondary" to="/installation.md">Installation guide <ArrowUpRight size={15} /></Link>
        {settings?.repositoryUrl && <a className="ih-button ih-secondary" href={settings.repositoryUrl}>
          GitHub repository <ArrowUpRight size={15} aria-hidden="true" /></a>}</div>
    </section>
    <Status error={site.error} />
  </main>;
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

const demoLimit = 12 * 1024 * 1024;
const createArchive = async (...args) => (await import("../studio/archive.js")).screenArchive(...args);
function demoImages() { return samples.map((image) => ({...image})); }

export function Demo() {
  const { brand } = useBranding();
  const [images, setImages] = useState(demoImages);
  const [studio, setStudio] = useState("image");
  const [tab, setTab] = useState("library");
  const [revision, reset] = useState(0);
  const [name, rename] = useState("Demo visitor");
  const [preview, setPreview] = useState(brand.name);
  const [feedback, setFeedback] = useState("");
  const [initial, setInitial] = useState(null);
  const currentImages = useRef(images);
  function updateImages(next) {
    currentImages.current = next;
    setImages(next);
  }
  const library = useMemo(() => ({
    list: async () => currentImages.current,
    open: async (id) => {
      const item = currentImages.current.find((image) => image.id === id);
      if (!item) throw new Error("This sample is unavailable.");
      if (item.blob) return item.blob;
      const result = await fetch(route(item.url));
      if (!result.ok) throw new Error("The bundled image could not be opened.");
      return result.blob();
    },
    save: async ({ blob, name }) => {
      const items = currentImages.current;
      if (items.reduce((total,image) => total+(image.blob?.size || 0),blob.size) > demoLimit ||
          items.length >= 15) throw new Error("The demonstration library is full. Reset it to save more images.");
      const url = URL.createObjectURL(blob);
      const item = { id:crypto.randomUUID(), name, url, blob, collection:"This demo session", visibility:"Private" };
      updateImages([...items,item]);
      return item;
    },
  }),[]);
  const demoProfile = <div className="ih-card ih-form-card"><h2>Profile preview</h2><Field label="Display name" value={name} onChange={(event) => rename(event.target.value)} />
    <p>Signed in for this preview as {name || "Demo visitor"}</p><h2>Example organization</h2><p>Screen Designers · Contributor</p></div>;
  return <main className="ih-landing"><PublicHeader settings={null} />
    <div className="ih-page"><header className="ih-content-head">
      <div><h1>Interactive demo</h1><p>Explore a sample workspace. Changes stay in this tab until you reset or reload.</p></div>
      <button className="ih-button ih-secondary" onClick={() => {
        images.forEach((image) => { if (image.blob) URL.revokeObjectURL(image.url); });
        updateImages(demoImages()); setTab("library"); rename("Demo visitor"); setPreview(brand.name); setInitial(null); setFeedback(""); reset((value) => value+1);
      }}>Reset demo</button>
    </header>
    <nav className="ih-inline" aria-label="Demo navigation">
      {[["library","Library"],["studio","Image Studio"],["screens","Multi-Screen Studio"],["profile","Profile and workspace"],["branding","Branding"]].map(([value,label]) =>
        <button className="ih-button ih-secondary" key={value} aria-pressed={value === tab} onClick={() => {
          setInitial(null); setTab(value); if (value === "studio" || value === "screens") setStudio(value === "screens" ? "screens" : "image");
        }}>{label}</button>
      )}
    </nav>
    {tab === "library" && <div className="ih-gallery-grid">{images.map((image) => <article className="ih-card ih-form-card" key={image.id}>
      <img src={image.blob ? image.url : route(image.url)} alt={image.name} />
      <h2>{image.name}</h2><p>{image.collection}</p>
      <Field label="Preview visibility"><select value={image.visibility} onChange={(event) => {
        const visibility = event.target.value;
        updateImages(currentImages.current.map((item) => item.id === image.id ? {...item,visibility} : item));
      }}><option>Private</option><option>Unlisted</option><option>Public</option></select></Field>
      <button className="ih-button ih-secondary" onClick={() => { setInitial(image.id); setStudio("image"); setTab("studio"); }}>Open in Studio</button>
      {!image.blob && <button className="ih-button ih-secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(new URL(route(image.url),window.location.origin).href); setFeedback("Sample image URL copied."); }
        catch { setFeedback("Open the sample image to copy its address."); }
      }}>Copy sample URL</button>}
    </article>)}</div>}
    {(tab === "studio" || tab === "screens") && <Studio key={`${revision}-${studio}`} mode={studio} library={library} initialId={initial} createArchive={createArchive} />}
    {tab === "profile" && demoProfile}
    {tab === "branding" && <><Field label="Preview name" value={preview} onChange={(event) => setPreview(event.target.value)} maxLength={80} />
      <BrandPreview brand={{...brand,name:preview}} /></>}
    <Status notice={feedback} /></div>
  </main>;
}
