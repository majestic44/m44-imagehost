import { FolderOpen, Image, Layers, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import ImageEditor from "./ImageEditor.jsx";
import ScreenEditor from "./ScreenEditor.jsx";
import { useStudioAction } from "./controls.jsx";
import { openBitmap } from "./render.js";
import "./studio.css";

const acceptedImages = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";

export default function Studio({ mode, library, initialId, createArchive }) {
  const [source, setSource] = useState(null);
  const [images, setImages] = useState([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [listBusy, setListBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const current = useRef(null);
  const request = useRef(0);
  const action = useStudioAction();
  const multi = mode === "screens";
  const HeadingIcon = multi ? Layers : Image;

  const open = useCallback(async (load) => {
    const revision = ++request.current;
    setOpening(true);
    setError("");
    try {
      const { blob, name } = await load();
      const bitmap = await openBitmap(blob);
      if (request.current !== revision) {
        bitmap.close();
        return;
      }
      current.current?.close();
      current.current = bitmap;
      setSource({ bitmap, name, revision });
    } catch (failure) {
      if (request.current === revision) setError(failure.message);
    } finally {
      if (request.current === revision) setOpening(false);
    }
  }, []);

  useEffect(() => () => { request.current++; current.current?.close(); }, []);
  useEffect(() => {
    if (!initialId || !library) return;
    open(async () => {
      const blob = await library.open(initialId);
      const owned = library.describe ? await library.describe(initialId) : (await library.list()).find((image) => image.id === initialId);
      return { blob, name: owned?.name || "shared-image" };
    });
  }, [initialId, library, open]);

  async function showLibrary() {
    if (libraryOpen) {
      setLibraryOpen(false);
      return;
    }
    setListBusy(true);
    setLibraryOpen(true);
    setError("");
    try {
      setImages(await library.list());
    } catch (failure) {
      setError(failure.message);
    } finally {
      setListBusy(false);
    }
  }

  function selectLocal(event) {
    const blob = event.target.files[0];
    event.target.value = "";
    if (!blob) return;
    setLibraryOpen(false);
    action.clear();
    open(async () => ({ blob, name: blob.name }));
  }

  function selectLibrary(event) {
    const image = images.find(({ id }) => id === event.target.value);
    if (!image) return;
    setLibraryOpen(false);
    action.clear();
    open(async () => ({ blob: await library.open(image.id), name: image.name }));
  }

  const disabled = opening || action.busy;
  return <div className="ih-page ih-studio">
    <header className="ih-content-head ih-studio-heading">
      <div>
        <h1>{multi ? "Multi-Screen Studio" : "Image Studio"}</h1>
        <p className="ih-muted">{multi ? "Split one image across a grid of displays." : "Crop, transform, and export an image."}</p>
      </div>
      <div className="ih-studio-actions" aria-label="Image source">
        <label className={`ih-button ${source ? "ih-secondary" : "ih-primary"} ih-library-upload`} data-disabled={disabled}>
          <Upload size={16} /> Open image
          <input type="file" aria-label="Open image" accept={acceptedImages} disabled={disabled} onChange={selectLocal} />
        </label>
        {library && <button className="ih-button ih-secondary" type="button" disabled={disabled || listBusy} aria-expanded={libraryOpen} onClick={showLibrary}>
          <FolderOpen size={16} /> Open from library
        </button>}
      </div>
    </header>
    {libraryOpen && <section className="ih-card ih-form-card ih-studio-library" aria-label="Choose a library image">
      {listBusy ? <p role="status">Loading your images…</p> : images.length ? <label className="ih-field">Library image
        <select defaultValue="" onChange={selectLibrary} disabled={disabled}>
          <option value="" disabled>Choose an image</option>
          {images.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label> : <p>Your Image Library is empty.</p>}
    </section>}
    {opening && <p role="status" className="ih-muted">Opening image…</p>}
    {error && <p role="alert" className="ih-error">{error}</p>}
    {!source && !opening && <section className="ih-card ih-studio-empty">
      <span className="ih-studio-empty-icon"><HeadingIcon size={28} aria-hidden="true" /></span>
      <h2>Open an image to begin</h2>
      <p className="ih-muted">PNG, JPEG, or WebP</p>
    </section>}
    {source && (multi
      ? <ScreenEditor key={source.revision} source={source} library={library} createArchive={createArchive} action={{ ...action, busy: disabled }} />
      : <ImageEditor key={source.revision} source={source} library={library} action={{ ...action, busy: disabled }} />)}
  </div>;
}
