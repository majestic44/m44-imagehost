import { ArrowLeftRight, Download, Save } from "lucide-react";
import { useCallback, useState } from "react";
import { ActionFeedback, CanvasPreview, FormatField, NumberField } from "./controls.jsx";
import { drawWall, encodeCanvas, exportFile, fileStem, formats, screenAt, wallDefaults, wallGeometry } from "./render.js";

export default function ScreenEditor({ source, library, createArchive, action }) {
  const [layout, setLayout] = useState(wallDefaults);
  const [format, setFormat] = useState("png");
  const [selected, setSelected] = useState(0);
  const [savedByLayout, setSavedByLayout] = useState({});
  const bitmap = source.bitmap;
  const grid = wallGeometry(layout);
  const active = grid ? Math.min(selected, grid.count - 1) : 0;
  const settingsKey = JSON.stringify({ layout, format });
  const saved = savedByLayout[settingsKey] ?? {};
  const stem = fileStem(source.name);
  const preview = useCallback((canvas) => {
    const dimensions = wallGeometry(layout);
    if (dimensions) drawWall(canvas, bitmap, layout, dimensions);
  }, [bitmap, layout]);

  function update(key, value) {
    setLayout((previous) => ({ ...previous, [key]: value }));
    action.clear();
  }

  function screenName(index) {
    const { row, column } = screenAt(index, grid.columns);
    return `${stem}-r${row + 1}-c${column + 1}.${formats[format].extension}`;
  }

  async function renderScreen(index, canvas) {
    drawWall(canvas, bitmap, layout, grid, screenAt(index, grid.columns));
    return { name: screenName(index), blob: await encodeCanvas(canvas, format) };
  }

  const count = grid?.count ?? 0;
  const indexes = Array.from({ length: count }, (_, index) => index);
  const allSaved = indexes.every((index) => saved[index]);

  function saveScreens(selection) {
    return action.run(async (report) => {
      const remaining = selection.filter((index) => !saved[index]);
      const canvas = document.createElement("canvas");
      let done = selection.length - remaining.length;
      for (const index of remaining) {
        report(`Saving screen ${done + 1} of ${selection.length}…`);
        try {
          const image = await library.save(await renderScreen(index, canvas));
          setSavedByLayout((previous) => ({
            ...previous, [settingsKey]: { ...previous[settingsKey], [index]: image },
          }));
          done++;
        } catch (error) {
          report(`${done} of ${selection.length} screens saved.`);
          throw new Error(`Screen ${index + 1}: ${error.message}`);
        }
      }
      report(selection.length === 1 ? "Screen saved to the Image Library." : `${done} screens saved to the Image Library.`);
    });
  }

  function downloadScreen() {
    return action.run(async (report) => {
      const file = await renderScreen(active, document.createElement("canvas"));
      exportFile(file.blob, file.name);
      report("Screen download prepared.");
    });
  }

  function downloadWall() {
    return action.run(async (report) => {
      const canvas = document.createElement("canvas");
      async function* files() {
        for (const index of indexes) {
          report(`Rendering screen ${index + 1} of ${count}…`);
          yield await renderScreen(index, canvas);
        }
      }
      const manifest = {
        columns: grid.columns, rows: grid.rows, screenWidth: grid.width, screenHeight: grid.height,
        origin: "top-left", order: "row-major",
        screens: indexes.map((index) => {
          const screen = screenAt(index, grid.columns);
          return { number: index + 1, row: screen.row + 1, column: screen.column + 1, file: screenName(index) };
        }),
      };
      const archive = await createArchive(files(), manifest);
      exportFile(archive, `${stem}-screens.zip`);
      report("Screen archive prepared.");
    });
  }

  const screen = grid ? screenAt(active, grid.columns) : null;
  return <div className="ih-studio-layout">
    <section className="ih-card ih-studio-stage" aria-label="Screen wall preview">
      <div className="ih-studio-card-head">
        <h2>Screen wall preview</h2>
        {grid && <span className="ih-studio-dimensions">{count} {count === 1 ? "screen" : "screens"} · {grid.fullWidth} × {grid.fullHeight} px</span>}
      </div>
      <div className="ih-studio-board">
        {grid ? <div className="ih-studio-wall" style={{ "--studio-ratio": grid.fullWidth / grid.fullHeight }}>
          <CanvasPreview draw={preview} label="Image split across the screen grid" />
          <div className="ih-studio-screen-grid" style={{ "--studio-columns": grid.columns, "--studio-rows": grid.rows }} role="group" aria-label="Select a screen">
            {indexes.map((index) => {
              const cell = screenAt(index, grid.columns);
              return <button type="button" key={index} aria-pressed={index === active} disabled={action.busy}
                aria-label={`Screen ${index + 1}, row ${cell.row + 1}, column ${cell.column + 1}`}
                onClick={() => { setSelected(index); action.clear(); }}><span>{index + 1}</span></button>;
            })}
          </div>
        </div> : <p>Enter valid grid and screen dimensions to preview the wall.</p>}
      </div>
      {screen && <div className="ih-studio-toolbar">
        <div><strong>Screen {active + 1}</strong><span className="ih-studio-selected-location">Row {screen.row + 1}, column {screen.column + 1}</span></div>
        <button className="ih-button ih-secondary" type="button" disabled={action.busy} onClick={downloadScreen}><Download size={16} /> Download screen</button>
      </div>}
    </section>
    <div className="ih-studio-inspector">
      <section className="ih-card ih-form-card">
        <h2>Screen layout</h2>
        <fieldset className="ih-studio-settings" disabled={action.busy}>
          <div className="ih-field-grid">
            <NumberField label="Columns" min={1} max={8} value={layout.columns} onChange={(value) => update("columns", value)} />
            <NumberField label="Rows" min={1} max={8} value={layout.rows} onChange={(value) => update("rows", value)} />
            <NumberField label="Screen width (px)" min={32} max={2048} value={layout.width} onChange={(value) => update("width", value)} />
            <NumberField label="Screen height (px)" min={32} max={2048} value={layout.height} onChange={(value) => update("height", value)} />
          </div>
          <button className="ih-button ih-secondary ih-studio-swap" type="button" onClick={() => {
            setLayout((previous) => ({ ...previous, width: previous.height, height: previous.width }));
            action.clear();
          }}><ArrowLeftRight size={16} /> Swap screen dimensions</button>
          {!grid && <p className="ih-error">Use 1–8 rows and columns, 32–2048 px per screen, and a wall up to 8192 px per side and 16 megapixels.</p>}
        </fieldset>
      </section>
      <section className="ih-card ih-form-card">
        <h2>Image placement</h2>
        <fieldset className="ih-studio-settings" disabled={action.busy}>
          <label className="ih-field">Fit
            <select value={layout.fit} onChange={(event) => update("fit", event.target.value)}>
              <option value="cover">Fill wall (crop to fit)</option>
              <option value="contain">Fit entire image</option>
              <option value="stretch">Stretch to fill</option>
            </select>
          </label>
          <label className="ih-field ih-studio-matte">Background color
            <input type="color" value={layout.matte} onChange={(event) => update("matte", event.target.value)} />
          </label>
        </fieldset>
      </section>
      <section className="ih-card ih-form-card">
        <h2>Export</h2>
        <fieldset className="ih-studio-settings" disabled={action.busy}>
          <FormatField value={format} onChange={(value) => { setFormat(value); action.clear(); }} />
          <div className="ih-studio-actions">
            {createArchive && <button className="ih-button ih-primary" type="button" disabled={!grid} onClick={downloadWall}><Download size={16} /> Download all (ZIP)</button>}
            {library && <>
              <button className="ih-button ih-secondary" type="button" disabled={!grid || !!saved[active]} onClick={() => saveScreens([active])}><Save size={16} /> Save screen</button>
              <button className="ih-button ih-secondary" type="button" disabled={!grid || allSaved} onClick={() => saveScreens(indexes)}>Save all to library</button>
            </>}
          </div>
        </fieldset>
        <ActionFeedback action={action} />
        {Object.keys(saved).length > 0 && <details className="ih-studio-links">
          <summary>{Object.keys(saved).length} hosted {Object.keys(saved).length === 1 ? "screen" : "screens"}</summary>
          <ul>{indexes.filter((index) => saved[index]).map((index) => <li key={index}><a href={saved[index].url}>Open screen {index + 1}</a></li>)}</ul>
        </details>}
      </section>
    </div>
  </div>;
}
