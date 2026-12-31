import { createContext, useContext, useEffect, useRef, useState } from "react";
import { api, route } from "../api.js";
import { accentStyle, defaults, iconUrl, pageTitle, sharingMetadata } from "./identity.js";

const Context = createContext(null);

function updateMetadata(brand, page) {
  document.title = pageTitle(brand, page);
  const icon = document.querySelector('link[rel="icon"]') || Object.assign(document.createElement("link"), { rel: "icon" });
  icon.href = route(iconUrl(brand));
  if (!icon.isConnected) document.head.append(icon);

  const social = sharingMetadata(brand);
  const fields = [
    ["name", "description", brand.description],
    ["property", "og:site_name", brand.name],
    ["property", "og:title", social.title],
    ["property", "og:description", social.description],
    ["property", "og:url", social.url],
    ["property", "og:image", social.image],
    ["name", "twitter:card", social.image ? "summary_large_image" : "summary"],
    ["name", "twitter:title", social.title],
    ["name", "twitter:description", social.description],
    ["name", "twitter:image", social.image],
  ];
  for (const [attribute, name, value] of fields) {
    let element = document.head.querySelector(`meta[${attribute}="${name}"]`);
    if (!value) element?.remove();
    else {
      if (!element) {
        element = document.createElement("meta");
        element.setAttribute(attribute, name);
        document.head.append(element);
      }
      element.content = value;
    }
  }
}

export default function BrandingProvider({ initial, page, children }) {
  const [brand, updateBrand] = useState(initial || defaults);
  const [appearance, setAppearance] = useState(null);
  const latest = useRef(0);
  function setBrand(value) {
    latest.current++;
    updateBrand(value);
  }
  useEffect(() => {
    let active = true;
    const refresh = () => {
      const version = ++latest.current;
      api("/api/config").then((value) => {
        if (active && latest.current === version) updateBrand(value);
      }).catch(() => {});
    };
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    refresh();
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.ihTheme = appearance || brand.theme;
    updateMetadata(brand, page);
  }, [brand, page, appearance]);

  return <Context.Provider value={{ brand, setBrand, setAppearance }}>
    <div className="ih-app" style={accentStyle(brand.accent)}>{children}</div>
  </Context.Provider>;
}

export function useBranding() {
  return useContext(Context);
}
