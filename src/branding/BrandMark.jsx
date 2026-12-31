import { Image } from "lucide-react";
import { defaults } from "./identity.js";
import { route } from "../api.js";

export default function BrandMark({ brand, className = "" }) {
  const src = brand.logo || (brand.name === defaults.name ? "/mark.svg" : "");
  return <span className={`ih-mark ${className}`} aria-hidden="true">
    {src ? <img src={route(src)} alt="" /> : <Image size={21} strokeWidth={1.8} />}
  </span>;
}
