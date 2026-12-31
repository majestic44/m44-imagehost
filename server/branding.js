import { z } from "zod";
import { defaults, assetFields, accentPattern, iconUrl, pageTitle, sharingMetadata } from "../src/branding/identity.js";
import { objectId } from "./assets.js";

const text = (limit) => z.string().trim().max(limit);
function publicUrl(originOnly) {
  return text(512).refine((value) => {
    if (!value) return true;
    if (!/^https?:\/\//i.test(value)) return false;
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password &&
        !/[?#\\]/.test(value) && !url.search && !url.hash && (!originOnly || url.pathname === "/");
    } catch {
      return false;
    }
  }, originOnly ? "Enter a complete HTTP(S) origin without a path." : "Enter an HTTP(S) URL without credentials, query or fragment.")
    .transform((value) => value && new URL(value).href.replace(/\/+$/, ""));
}

export const brandingSchema = z.strictObject({
  name: text(80).min(1, "Enter an application name."),
  description: text(240),
  tabTitle: text(100),
  accent: z.string().regex(accentPattern, "Enter a six-digit HEX color.").transform((value) => value.toUpperCase()),
  theme: z.enum(["light", "dark", "system"]),
  loginTitle: text(120),
  loginDescription: text(240),
  attribution: z.boolean(),
  appUrl: publicUrl(false),
  footerText: text(160).default(""),
  deliveryUrl: publicUrl(false),
  socialTitle: text(120),
  socialDescription: text(240),
});

export function publicBranding(row) {
  const settings = row ? JSON.parse(row.branding) : {};
  const approved = Object.fromEntries(Object.keys(defaults).map((key) => [key, settings[key] ?? defaults[key]]));
  for (const key of assetFields) {
    approved[key] = objectId.test(approved[key] ?? "") ? `/branding-assets/${approved[key]}` : null;
  }
  return approved;
}

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

export function brandedDocument(template, brand, page, privateInstance = false, basePath = "", selfHosted = false) {
  const social = sharingMetadata(brand);
  const meta = (attribute, name, value) => value ? `<meta ${attribute}="${name}" content="${escapeHtml(value)}">` : "";
  const entries = [
    `<title>${escapeHtml(pageTitle(brand, page))}</title>`,
    `<link rel="icon" href="${escapeHtml(basePath + iconUrl(brand))}">`,
    meta("name", "description", brand.description),
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", brand.name),
    meta("property", "og:title", social.title),
    meta("property", "og:description", social.description),
    meta("property", "og:url", social.url),
    meta("property", "og:image", social.image),
    meta("name", "twitter:card", social.image ? "summary_large_image" : "summary"),
    meta("name", "twitter:title", social.title),
    meta("name", "twitter:description", social.description),
    meta("name", "twitter:image", social.image),
    `<script type="application/json" id="imagehost-branding">${JSON.stringify(brand).replaceAll("<", "\\u003c")}</script>`,
  ];
  const registration = privateInstance ? ' data-ih-registration="closed"' : "";
  const mode = selfHosted ? ' data-ih-self-hosted=""' : "";
  return template.replace(/(src|href)="(?:\.)?\/assets\//g, `$1="${basePath}/assets/`)
    .replace('<html lang="en">', `<html lang="en" data-ih-theme="${brand.theme}" data-ih-base="${basePath}"${registration}${mode}>`)
    .replace("<!-- runtime-branding -->", () => entries.join("\n"));
}

