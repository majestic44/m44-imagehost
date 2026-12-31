import { useCallback, useEffect, useState } from "react";
import { api, route } from "../api.js";

export const displayBytes = (size) => size >= 1024 ** 2
  ? (size / 1024 ** 2).toFixed(1) + " MiB" : Math.ceil(size / 1024) + " KiB";
export const localDate = (time) => time ? new Date(time).toLocaleString() : "Unavailable";
export const externalLink = (url) => new URL(url, window.location.origin).href;
export const Link = ({ to, ...props }) => <a href={route(to)} {...props} />;

export function Status({ error, notice }) {
  return <>{error && <p role="alert" className="ih-error">{error}</p>}{notice && <p role="status">{notice}</p>}</>;
}

export function useResource(path) {
  const [value, set] = useState(null);
  const [error, fail] = useState("");
  const reload = useCallback(() => {
    if (path) return api(path).then(set).catch((failure) => fail(failure.message));
  }, [path]);
  useEffect(() => {
    let active = true;
    set(null);
    fail("");
    if (path) api(path).then((result) => { if (active) set(result); })
      .catch((failure) => { if (active) fail(failure.message); });
    return () => { active = false; };
  }, [path]);
  return { value, set, error, fail, reload };
}

export function useMutation() {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(action, message) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const result = await action();
      if (message) setNotice(message);
      return result;
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, setNotice, status: { error, notice } };
}

export function imageForm(file) {
  const data = new FormData();
  data.append("image", file);
  return data;
}

export function Field({ label, children, ...input }) {
  return <label className="ih-field">{label}{children ?? <input {...input} />}</label>;
}
