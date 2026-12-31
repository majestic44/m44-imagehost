import { useEffect, useState } from "react";
import { assetFields, assetRules, defaults } from "./identity.js";

export default function useBrandDraft(saved) {
  const [draft, setDraft] = useState(saved);
  const [files, setFiles] = useState({});
  const [previews, setPreviews] = useState({});
  const [removed, setRemoved] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    const next = Object.fromEntries(Object.entries(files).map(([field, file]) => [field, URL.createObjectURL(file)]));
    setPreviews(next);
    return () => Object.values(next).forEach((url) => URL.revokeObjectURL(url));
  }, [files]);

  function update(field, value) {
    setDraft((prior) => ({ ...prior, [field]: value }));
  }

  function onAsset(field, file) {
    const rule = assetRules[field];
    if (file && file.size > rule.mb * 1024 ** 2) {
      setError(`${rule.label} must be at most ${rule.mb} MB.`);
      return;
    }
    const replacement = { ...files };
    if (file) replacement[field] = file;
    else delete replacement[field];
    setFiles(replacement);
    setRemoved((prior) => [...prior.filter((value) => value !== field), ...(file ? [] : [field])]);
    if (!file) update(field, null);
    setError("");
  }

  function reset(next = saved, remove = []) {
    setDraft(next);
    setFiles({});
    setRemoved(remove);
    setError("");
  }

  return {
    brand: { ...draft, ...previews }, files, error, setError, update, onAsset,
    dirty: JSON.stringify(draft) !== JSON.stringify(saved) || Boolean(Object.keys(files).length || removed.length),
    cancel: () => reset(),
    restore: () => reset(defaults, assetFields),
    accept: (next) => reset(next),
    payload: {
      branding: Object.fromEntries(Object.entries(draft).filter(([field]) => !assetFields.includes(field))),
      remove: removed,
    },
  };
}
