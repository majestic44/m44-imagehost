export const basePath = typeof document === "undefined" ? "" : document.documentElement.dataset.ihBase || "";
export const route = (path) => path.startsWith("/") && !path.startsWith("//") ? basePath + path : path;

export async function api(path, { method = "GET", data, token } = {}) {
  const headers = {};
  if (method !== "GET") headers["X-ImageHost-Request"] = "1";
  if (token) headers["X-Setup-Token"] = token;
  if (data && !(data instanceof FormData)) headers["Content-Type"] = "application/json";
  const response = await fetch(route(path), {
    method, headers, cache: "no-store",
    body: data instanceof FormData ? data : data ? JSON.stringify(data) : undefined,
  });
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The request could not be completed.");
  return result;
}

export function brandingForm(settings, files) {
  const data = new FormData();
  data.append("settings", JSON.stringify(settings));
  for (const [key, file] of Object.entries(files)) data.append(key, file);
  return data;
}
