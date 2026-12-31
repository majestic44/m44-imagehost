import { Download, FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw, Save } from "lucide-react";
import { useCallback, useState } from "react";
import { ActionFeedback, CanvasPreview, FormatField, NumberField, RangeField } from "./controls.jsx";
import { drawImageEdit, encodeCanvas, exportFile, fileStem, formats, imageDefaults, imageGeometry } from "./render.js";

const ratios = ["original", "1:1", "4:3", "3:2", "16:9", "9:16"];

export default function ImageEditor({ source, library, action }) {
  const [edit, setEdit] = useState(imageDefaults);
  const [format, setFormat] = useState("png");
  const [saved, setSaved] = useState(null);
  const bitmap = source.bitmap;
  const geometry = imageGeometry(bitmap, edit);
  const preview = useCallback((canvas) => drawImageEdit(canvas, bitmap, edit, format, true), [bitmap, edit, format]);
  const settingsKey = JSON.stringify({ edit, format });
  const published = saved?.settingsKey === settingsKey ? saved.image : null;

  function update(key, value) {
    setEdit((previous) => ({ ...previous, [key]: value }));
    action.clear();
  }

  function exportEdit(save) {
    return action.run(async (report) => {
      const canvas = document.createElement("canvas");
      drawImageEdit(canvas, bitmap, edit, format);
      const blob = await encodeCanvas(canvas, format);
      const name = `${fileStem(source.name)}-edited.${formats[format].extension}`;
      if (save) {
        const image = await library.save({ blob, name });
        setSaved({ settingsKey, image });
        report("Edited copy saved to the Image Library.");
      } else {
        exportFile(blob, name);
        report("Download prepared.");
      }
    });
  }

  return <div className="ih-studio-layout">
    <section className="ih-card ih-studio-stage" aria-label="Image preview">
      <div className="ih-studio-card-head">
        <h2>Preview</h2>
        <span className="ih-studio-dimensions">{geometry.valid ? `${geometry.output.width} × ${geometry.output.height} px` : "Invalid output size"}</span>
      </div>
      <div className="ih-studio-board">
        <CanvasPreview draw={preview} label="Edited image preview" className="ih-studio-image-preview" />
      </div>
      <div className="ih-studio-toolbar">
        <span className="ih-studio-file-name">{source.name}</span>
        <button className="ih-button ih-secondary" type="button" disabled={action.busy} onClick={() => {
          setEdit(imageDefaults);
          setFormat("png");
          action.clear();
        }}>Reset edits</button>
      </div>
    </section>
    <div className="ih-studio-inspector">
      <section className="ih-card ih-form-card">
        <h2>Transform</h2>
        <fieldset className="ih-studio-settings" disabled={action.busy}>
          <div className="ih-studio-transform" role="group" aria-label="Rotate and flip">
            <button className="ih-button ih-secondary" type="button" aria-label="Rotate left" title="Rotate left" onClick={() => update("rotation", (edit.rotation + 270) % 360)}><RotateCcw size={17} /></button>
            <button className="ih-button ih-secondary" type="button" aria-label="Rotate right" title="Rotate right" onClick={() => update("rotation", (edit.rotation + 90) % 360)}><RotateCw size={17} /></button>
            <button className="ih-button ih-secondary" type="button" aria-label="Flip horizontally" title="Flip horizontally" aria-pressed={edit.flipX} onClick={() => update("flipX", !edit.flipX)}><FlipHorizontal2 size={17} /></button>
            <button className="ih-button ih-secondary" type="button" aria-label="Flip vertically" title="Flip vertically" aria-pressed={edit.flipY} onClick={() => update("flipY", !edit.flipY)}><FlipVertical2 size={17} /></button>
          </div>
          <label className="ih-field">Crop aspect ratio
            <select value={edit.ratio} onChange={(event) => update("ratio", event.target.value)}>
              {ratios.map((ratio) => <option key={ratio} value={ratio}>{ratio === "original" ? "Original" : ratio}</option>)}
            </select>
          </label>
          {edit.ratio !== "original" && <>
            {geometry.crop.width < geometry.width - 0.01 && <RangeField label="Horizontal crop position" value={edit.focusX} max={100} onChange={(value) => update("focusX", value)} />}
            {geometry.crop.height < geometry.height - 0.01 && <RangeField label="Vertical crop position" value={edit.focusY} max={100} onChange={(value) => update("focusY", value)} />}
          </>}
        </fieldset>
      </section>
      <section className="ih-card ih-form-card">
        <h2>Adjustments</h2>
        <fieldset className="ih-studio-settings" disabled={action.busy}>
          <RangeField label="Brightness" value={edit.brightness} onChange={(value) => update("brightness", value)} />
          <RangeField label="Contrast" value={edit.contrast} onChange={(value) => update("contrast", value)} />
          <RangeField label="Saturation" value={edit.saturation} onChange={(value) => update("saturation", value)} />
        </fieldset>
      </section>
      <section className="ih-card ih-form-card">
        <h2>Export</h2>
        <fieldset className="ih-studio-settings" disabled={action.busy}>
          <NumberField label="Longest edge (px)" min={1} max={4096} placeholder="Original, up to 4096" value={edit.edge} onChange={(value) => update("edge", value)} />
          <FormatField value={format} onChange={(value) => { setFormat(value); action.clear(); }} />
          {!geometry.valid && <p className="ih-error">Enter a longest edge from 1 to 4096 pixels.</p>}
          <div className="ih-studio-actions">
            <button className="ih-button ih-primary" type="button" disabled={!geometry.valid} onClick={() => exportEdit(false)}><Download size={16} /> Download image</button>
            {library && <button className="ih-button ih-secondary" type="button" disabled={!geometry.valid || !!published} onClick={() => exportEdit(true)}><Save size={16} /> Save to library</button>}
          </div>
        </fieldset>
        <ActionFeedback action={action} />
        {published && <a className="ih-studio-link" href={published.url}>Open hosted image</a>}
      </section>
    </div>
  </div>;
}
