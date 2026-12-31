import { useState } from "react";
import { ArrowUpRight, Copy, Ellipsis, Grid2X2, HardDrive, Images, List, Plus, Search, Share2, Upload } from "lucide-react";
import { api, route } from "../api.js";
import { useBranding } from "../branding/BrandingProvider.jsx";
import { displayBytes, externalLink, Field, imageForm, Link, localDate, Status, useMutation, useResource } from "./common.jsx";

const secondary = "ih-button ih-secondary";
const options = [["private","Private"],["unlisted","Anyone with the link"],["public","Public"]];
const formats = "image/png,image/jpeg,image/webp";

export function Sharing({ type, id }) {
  const path = `/api/${type}/${id}/shares`;
  const data = useResource(path);
  const orgs = useResource("/api/organizations");
  const mutation = useMutation();
  const [kind, changeKind] = useState("users");
  return <form className="ih-form" onSubmit={(event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    mutation.run(async () => {
      await api(path,{method:"POST",data:fields});
      form.reset();
      await data.reload();
    },"Access granted.");
  }}>
    <Field label="Share with"><select value={kind} onChange={(event) => changeKind(event.target.value)}>
      <option value="users">Registered user</option><option value="organizations">Organization</option>
    </select></Field>
    {kind === "users" ? <Field label="Recipient email" name="email" type="email" required /> :
      <Field label="Recipient organization"><select name="organization" required defaultValue="">
        <option value="" disabled>Select an organization</option>{orgs.value?.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
      </select></Field>}
    <button className={secondary} disabled={mutation.busy}>Grant access</button>
    {Object.entries(data.value || {}).flatMap(([group,list]) => list.map((entry) => <div className="ih-inline" key={group+entry.id}>
      <span>{entry.email || entry.name}</span>
      <button type="button" className={secondary} disabled={mutation.busy} onClick={() => mutation.run(async () => {
        await api(`${path}/${group}/${entry.id}`,{method:"DELETE"}); await data.reload();
      },"Access revoked.")}>Revoke</button>
    </div>))}
    <Status error={data.error || orgs.error || mutation.status.error} notice={mutation.status.notice} />
  </form>;
}

export function ImageCards({ images, list = false, selected, select, mutate, reload, org, compact = false, recent = false }) {
  const [sharing, setSharing] = useState("");
  return <div className={["ih-library-grid", list && "ih-library-list", recent && "ih-recent-grid"].filter(Boolean).join(" ")}>
    {images.map((image) => {
      const { id,name,url,preview,visibility,size,mime,created,width,height,originalName,editable,shareable } = image;
      const studioQuery = `?image=${id}` + (org ? `&org=${org}` : "");
      const filename = originalName && originalName !== name ? ` · Uploaded as ${originalName}` : "";
      const orientation = width && height ? (width === height ? "Square" : width > height ? "Landscape" : "Portrait") : null;
      const format = mime?.split("/")[1].toUpperCase();
      const copy = () => mutate.run(() => navigator.clipboard.writeText(externalLink(url)), "Image link copied.");
      const download = route((preview || "/images/"+id)+"?download=1");
      return <div className="ih-image-card" key={id}>
        <img loading="lazy" src={route(preview || "/images/"+id)} alt={name} />
        <div className="ih-image-content">
          <a className="ih-image-title" href={url}>{name} <ArrowUpRight size={13} /></a>
          {recent && <p className="ih-image-meta">{[orientation, format].filter(Boolean).join(" · ")}</p>}
          {!compact && <p className="ih-image-meta">{format} · {displayBytes(size)}
            {width && height ? ` · ${width} × ${height}` : ""} · {localDate(created)}{filename}</p>}
          {recent ? <div className="ih-recent-actions">
            <button className={secondary} type="button" onClick={copy}><Copy size={13} /> Copy Link</button>
            <a className="ih-recent-icon" href={url} aria-label={`Open image ${name}`} title="Open image"><ArrowUpRight size={16} /></a>
            <details className="ih-recent-menu">
              <summary aria-label={`Actions for ${name}`} title="Image actions"><Ellipsis size={18} /></summary>
              <div>
                <a href={download}>Download image</a>
                <Link to={"/image-studio"+studioQuery}>Edit in Image Studio</Link>
                <Link to={"/multi-screen-studio"+studioQuery}>Split into screens</Link>
              </div>
            </details>
          </div> : <div className="ih-library-tools">
            <a href={url}>Open Image</a>
            <button type="button" onClick={copy}>Copy Link</button>
            <a href={download}>Download Image</a>
            <Link to={"/image-studio"+studioQuery}>Edit</Link>
            <Link to={"/multi-screen-studio"+studioQuery}>Split into screens</Link>
          </div>}
          {editable && !compact && <>
            <div className="ih-inline">
              {shareable && <><label className="ih-library-visibility">Visibility<select aria-label={`Visibility for ${name}`} value={visibility} disabled={mutate.busy} onChange={(event) => {
                const next = event.target.value;
                mutate.run(async () => { await api("/api/images/"+id,{method:"PATCH",data:{visibility:next}}); await reload?.(); }, "Visibility updated.");
              }}>{options.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <button type="button" className={secondary} onClick={() => setSharing(sharing === id ? "" : id)}>Share</button></>}
              <button type="button" className={secondary} onClick={() => {
                const next = window.prompt("Rename image",name);
                if (next?.trim() && next !== name) mutate.run(async () => {
                  await api("/api/images/"+id,{method:"PATCH",data:{name:next}}); await reload?.();
                },"Image renamed.");
              }}>Rename</button>
              {select && <label className="ih-inline"><input type="checkbox" aria-label={`Select ${name}`}
                checked={selected.includes(id)} onChange={() => select(id)} /> Select</label>}
            </div>
            {visibility === "unlisted" && <p className="ih-image-meta">Anyone with this direct link can view the image.</p>}
            {sharing === id && <Sharing type="images" id={id} />}
          </>}
        </div>
      </div>;
    })}
  </div>;
}

export default function Library({ dashboard = false, org, canUpload = true }) {
  const { brand } = useBranding();
  const [query, search] = useState("");
  const [format, setFormat] = useState("");
  const [visibility, setVisibility] = useState("");
  const [sort, setSort] = useState("newest");
  const [offset, page] = useState(0);
  const [list, setList] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [selection, select] = useState([]);
  const filter = new URLSearchParams({q:query,sort,offset});
  if (org) filter.set("org",org);
  if (format) filter.set("format",format);
  if (visibility) filter.set("visibility",visibility);
  const images = useResource("/api/images?"+filter);
  const account = useResource(dashboard ? "/api/account" : null);
  const summary = useResource(dashboard ? "/api/dashboard" : null);
  const mutation = useMutation();
  const toggle = (id) => select((previous) => previous.includes(id) ? previous.filter((key) => key !== id) : [...previous,id]);
  const refine = (setter) => (event) => { setter(event.target.value); page(0); select([]); };
  const runUpload = (files) => mutation.run(async () => {
    const messages = [];
    for (const file of files) {
      try {
        await api("/api/images"+(org ? "?org="+org : ""),{method:"POST",data:imageForm(file)});
      } catch (failure) { messages.push(file.name + " — " + failure.message); }
    }
    await images.reload();
    await summary.reload();
    if (messages.length) throw new Error(messages.join(" "));
    mutation.setNotice(files.length === 1 ? "Image uploaded." : `${files.length} images uploaded.`);
  });
  return <div className={dashboard ? "ih-page ih-dashboard" : "ih-page"}>
    <header className="ih-content-head"><div><h1>{dashboard ? "My workspace" : "Image Library"}</h1>
      {dashboard ? <p className="ih-muted">{brand.description}</p> : null}</div>
      {canUpload && <label className="ih-button ih-primary ih-library-upload">{dashboard ? <Plus size={17} /> : <Upload size={16} />}
        {mutation.busy ? "Working…" : dashboard ? "Upload" : "Upload image"}
        <input aria-label="Upload image" type="file" accept={formats} multiple disabled={mutation.busy} onChange={(event) => {
          const files = Array.from(event.target.files); event.target.value = "";
          if (files.length) runUpload(files);
        }} />
      </label>}
    </header>
    {dashboard && summary.value && <section className="ih-dashboard-overview" aria-label="Workspace overview">
      <Link className="ih-dashboard-metric ih-card" to="/library"><Images size={17} aria-hidden="true" />
        <strong>{summary.value.imageCount}</strong><span>My images</span></Link>
      <Link className="ih-dashboard-metric ih-card" to="/shared"><Share2 size={17} aria-hidden="true" />
        <strong>{summary.value.sharedCount}</strong><span>Shared images</span></Link>
      <Link className="ih-dashboard-metric ih-card" to="/profile"><HardDrive size={17} aria-hidden="true" />
        <strong>{displayBytes(summary.value.bytes)}</strong><span>Storage{account.value?.quota ? ` · ${account.value.quota} MiB quota` : ""}</span></Link>
    </section>}
    {!dashboard && <div className="ih-library-filters">
      <Field label="Search images" type="search" maxLength={160} value={query} onChange={refine(search)} />
      <Field label="Sort by"><select value={sort} onChange={refine(setSort)}><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="name">Name</option><option value="size">File size</option></select></Field>
      <Field label="Format"><select value={format} onChange={refine(setFormat)}><option value="">All formats</option><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select></Field>
      <Field label="Filter by visibility"><select value={visibility} onChange={refine(setVisibility)}><option value="">All visibility settings</option>
        {options.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
      <button className={secondary} onClick={() => setList(!list)}>{list ? "Grid view" : "List view"}</button>
    </div>}
    <Status error={images.error || summary.error || mutation.status.error} notice={mutation.status.notice} />
    {selection.length > 0 && <div className="ih-inline" aria-label="Bulk actions"><span>{selection.length} selected</span>
      <button type="button" className={secondary} disabled={mutation.busy} onClick={() => {
        if (window.confirm(`Permanently remove ${selection.length} selected images and their links?`)) mutation.run(async () => {
          for (const id of selection) await api("/api/images/"+id,{method:"DELETE"});
          select([]);
          await images.reload();
        },"Selected images deleted.");
      }}>Delete selected</button>
      <button type="button" className={secondary} disabled={mutation.busy} onClick={() => mutation.run(async () => {
        for (const id of selection) {
          const image = images.value?.find((item) => item.id === id);
          if (image?.shareable) await api("/api/images/"+id,{method:"PATCH",data:{visibility:"private"}});
        }
        await images.reload();
      },"Selected images you manage are now private.")}>Make selected private</button>
      <button type="button" className={secondary} onClick={() => select([])}>Clear selection</button>
    </div>}
    <section className={dashboard ? "ih-recent-images" : "ih-card ih-form-card"} onDragOver={canUpload ? (event) => event.preventDefault() : undefined}
      onDrop={canUpload ? (event) => {
        event.preventDefault();
        const files = Array.from(event.dataTransfer.files);
        if (!mutation.busy && files.length) runUpload(files);
      } : undefined}>
      <div className="ih-recent-heading"><h2>{dashboard ? "Recent images" : "Your images"}</h2>
        {dashboard && <div className="ih-recent-controls" aria-label="Recent image view options">
          <button type="button" aria-label="Search recent images" aria-expanded={searchOpen} aria-controls="ih-recent-search"
            title="Search recent images" onClick={() => { setSearchOpen(!searchOpen); if (searchOpen) search(""); }}><Search size={17} /></button>
          <button type="button" aria-label="Grid view" aria-pressed={!list} title="Grid view" onClick={() => setList(false)}><Grid2X2 size={17} /></button>
          <button type="button" aria-label="List view" aria-pressed={list} title="List view" onClick={() => setList(true)}><List size={19} /></button>
        </div>}
      </div>
      {dashboard && searchOpen && <Field label="Filter images by name" id="ih-recent-search" type="search" autoFocus
        maxLength={160} value={query} onChange={refine(search)} />}
      {images.value?.length ? <ImageCards images={images.value.slice(0,dashboard ? 8 : undefined)} list={list} compact={dashboard} recent={dashboard}
        selected={selection} select={toggle} mutate={mutation} reload={images.reload} org={org} /> :
        <p className="ih-muted">{images.value ? (canUpload ? "No images found. Upload or drop images here." : "No images found.") : "Loading images…"}</p>}
    </section>
    {dashboard && Boolean(summary.value?.collections.length) && <section className="ih-card ih-form-card">
      <h2>Recent collections</h2>
      <div className="ih-inline">{summary.value.collections.map((group) =>
        <Link to={"/collections?id="+group.id} key={group.id}>{group.name}</Link>)}</div>
    </section>}
    {!dashboard && <div className="ih-inline">
      {offset > 0 && <button className={secondary} onClick={() => {page(offset - 200); select([]);}}>Previous images</button>}
      {images.value?.length === 200 && <button className={secondary} onClick={() => {page(offset + 200); select([]);}}>Next images</button>}
    </div>}
  </div>;
}
