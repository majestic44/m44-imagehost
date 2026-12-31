import { api, route } from "../api.js";

export function createStudioLibrary(org = null) {
  const link = "/api/images" + (org ? "?org=" + encodeURIComponent(org) : "");
  return {
    list: () => api(link),
    describe: (id) => api("/api/images/"+encodeURIComponent(id)),
    async open(id) {
      const response = await fetch(route(`/images/${encodeURIComponent(id)}`));
      if (!response.ok) throw new Error("The library image could not be opened.");
      return response.blob();
    },
    async save({ blob, name }) {
      const data = new FormData();
      data.append("image", blob, name);
      return api(link, { method: "POST", data });
    },
  };
}

export const studioLibrary = createStudioLibrary();
