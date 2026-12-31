export const defaults = Object.freeze({
  name: "M44 ImageHost",
  description: "A workspace for hosting and sharing images.",
  tabTitle: "",
  accent: "#528AFF",
  theme: "dark",
  loginTitle: "",
  loginDescription: "",
  attribution: true,
  footerText: "",
  appUrl: "",
  deliveryUrl: "",
  socialTitle: "",
  socialDescription: "",
  logo: null,
  favicon: null,
  socialImage: null,
});

export const assetFields = ["logo", "favicon", "socialImage"];

export const assetRules = {
  logo: { label: "Application logo", mb: 2, pixels: 2048 },
  favicon: { label: "Browser favicon", mb: 1, pixels: 512 },
  socialImage: { label: "Social sharing image", mb: 4, pixels: 2048 },
};

export const accentPattern = /^#[0-9a-f]{6}$/i;

export function pageTitle(brand, page) {
  const title = brand.tabTitle || brand.name;
  return page ? `${page} · ${title}` : title;
}

export function accentStyle(accent) {
  const color = accentPattern.test(accent) ? accent : defaults.accent;
  const rgb = [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  return { "--ih-accent": color, "--ih-on-accent": luminance > 0.179 ? "#000000" : "#ffffff" };
}

export function iconUrl(brand) {
  return brand.favicon || brand.logo || (brand.name === defaults.name ? "/mark.svg" : "/generic-mark.svg");
}

export function sharingMetadata(brand) {
  const image = brand.socialImage || brand.logo;
  return {
    title: brand.socialTitle || brand.name,
    description: brand.socialDescription || brand.description,
    url: brand.appUrl,
    image: image && brand.appUrl ? new URL(image.slice(1), brand.appUrl.replace(/\/$/, "") + "/").href : image,
  };
}
