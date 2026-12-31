import { useEffect, useRef, useState } from "react";
import { formats } from "./render.js";

export function CanvasPreview({ draw, label, ...props }) {
  const ref = useRef(null);
  useEffect(() => { draw(ref.current); }, [draw]);
  return <canvas {...props} ref={ref} role="img" aria-label={label} />;
}

export function FormatField({ value, onChange }) {
  return <label className="ih-field">File format
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      {Object.entries(formats).map(([key, format]) => <option key={key} value={key}>{format.label}</option>)}
    </select>
  </label>;
}

export function RangeField({ label, value, min = 0, max = 200, onChange }) {
  return <label className="ih-field ih-studio-range">
    <span>{label}<span className="ih-studio-range-value" aria-hidden="true">{value}%</span></span>
    <input type="range" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} />
  </label>;
}

export function NumberField({ label, value, min, max, placeholder, onChange }) {
  return <label className="ih-field">{label}
    <input type="number" min={min} max={max} placeholder={placeholder} value={value}
      onChange={(event) => onChange(event.target.value)} />
  </label>;
}

export function useStudioAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  async function run(task) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      await task(setStatus);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, status, run, clear: () => { setError(""); setStatus(""); } };
}

export function ActionFeedback({ action }) {
  return <>
    {action.status && <p className="ih-status" role="status">{action.status}</p>}
    {action.error && <p className="ih-error" role="alert">{action.error}</p>}
  </>;
}
