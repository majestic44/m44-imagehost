import { useState } from "react";
import BrandMark from "./BrandMark.jsx";
import { route } from "../api.js";

export default function BrandLockup({ brand, preview = false }) {
  const [failedSource, setFailedSource] = useState(null);
  const source = brand.logo ? route(brand.logo) : null;
  if (source && source !== failedSource) {
    return <img className={preview ? "ih-mini-full-logo" : "ih-full-brand-logo"}
      src={source} alt={brand.name} onError={() => setFailedSource(source)} />;
  }
  return <><BrandMark brand={{ ...brand, logo: null }} /><strong>{brand.name}</strong></>;
}
