import { expect, test } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createApp } from "../server/app.js";
import { assetFields, defaults } from "../src/branding/identity.js";

async function fixture() {
  const pixels = Buffer.alloc(64 * 64 * 3);
  const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const color = colors[Math.floor(y / 32) * 2 + Math.floor(x / 32)];
      pixels.set(color, (y * 64 + x) * 3);
    }
  }
  return sharp(pixels, { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer();
}

async function download(page, name) {
  const promise = page.waitForEvent("download");
  await page.getByRole("button", { name, exact: true }).click();
  const output = await promise;
  return { name: output.suggestedFilename(), bytes: await readFile(await output.path()) };
}

async function centralPixel(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 3;
  return [...data.subarray(offset, offset + 3)];
}

test("both branded studios edit, split, download and host images across dashboard orientations", async ({ page }) => {
  test.setTimeout(60_000);
  const directory = await mkdtemp(join(tmpdir(), "imagehost-studio-"));
  const setupToken = randomBytes(32).toString("hex");
  const service = createApp({ directory, setupToken, secureCookies: false });
  const server = service.app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const admin = { email: "studio@example.test", password: "studio test passphrase" };

  try {
    const image = await fixture();
    const branding = Object.fromEntries(Object.entries(defaults).filter(([key]) => !assetFields.includes(key)));
    const data = new FormData();
    data.append("settings", JSON.stringify({
      branding: { ...branding, name: "Cinder Workshop", accent: "#7343B5", theme: "dark", attribution: false },
      admin, limits: { uploadLimit: 2, storageLimit: 20 },
    }));
    data.append("logo", new Blob([image]), "cinder.png");
    const setup = await fetch(base + "/api/setup", { method: "POST", body: data, headers: {
      "X-Setup-Token": setupToken, "X-ImageHost-Request": "1",
    } });
    expect(setup.status).toBe(201);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + "/login");
    await page.getByLabel("Email", { exact: true }).fill(admin.email);
    await page.getByLabel("Password", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("link", { name: "Image Studio", exact: true }).click();
    await expect(page).toHaveTitle("Image Studio · Cinder Workshop");
    await expect(page.getByRole("link", { name: "Cinder Workshop" }).locator("img")).toHaveAttribute("src", /\/branding-assets\//);
    await expect(page.locator("html")).toHaveAttribute("data-ih-theme", "dark");
    await expect(page.locator(".ih-studio")).toHaveCSS("--ih-accent", "#7343B5");
    await expect(page.locator(".ih-studio-layout")).toHaveCount(0);
    await page.getByLabel("Open image", { exact: true }).setInputFiles({ name: "reference.png", mimeType: "image/png", buffer: image });
    await expect(page.getByRole("img", { name: "Edited image preview" })).toBeVisible();
    const desktopColumns = await page.locator(".ih-studio-layout").evaluate((element) => getComputedStyle(element).gridTemplateColumns);
    expect(desktopColumns.split(" ")).toHaveLength(2);

    await page.getByRole("button", { name: "Rotate right", exact: true }).click();
    await page.getByRole("button", { name: "Flip horizontally" }).click();
    await page.getByLabel("Crop aspect ratio").selectOption("4:3");
    await page.getByLabel("Longest edge (px)").fill("48");
    const saturation = page.getByRole("slider", { name: "Saturation" });
    await saturation.press("Home");
    await expect(saturation).toHaveValue("0");
    const edited = await download(page, "Download image");
    expect(edited.name).toBe("reference-edited.png");
    const dimensions = await sharp(edited.bytes).metadata();
    expect([dimensions.width, dimensions.height]).toEqual([48, 36]);
    const transformed = await sharp(edited.bytes).raw().toBuffer();
    expect([...transformed.subarray(0, 3)]).toEqual([54, 54, 54]);
    await page.getByRole("button", { name: "Save to library" }).click();
    await expect(page.getByRole("link", { name: "Open hosted image" })).toBeVisible();

    await page.getByRole("link", { name: "Dashboard", exact: true }).click();
    await expect(page.getByRole("heading",{name:"My workspace"})).toBeVisible();
    await page.getByRole("button",{name:"List view"}).click();
    await expect(page.getByRole("button",{name:"List view"})).toHaveAttribute("aria-pressed","true");
    await page.getByRole("button",{name:"Search recent images"}).click();
    await page.getByRole("searchbox",{name:"Filter images by name"}).fill("does-not-exist");
    await expect(page.getByText("No images found.",{exact:false})).toBeVisible();
    await page.getByRole("button",{name:"Search recent images"}).click();
    await expect(page.getByRole("link",{name:"reference-edited.png",exact:true})).toBeVisible();
    await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link", { name: "My Library", exact: true }).click();
    await expect(page.getByRole("link", { name: "reference-edited.png" })).toBeVisible();
    const canonical = await page.getByRole("link", { name:"Open Image",exact:true }).getAttribute("href");
    expect(canonical).toMatch(/\/images\/[a-f0-9-]{36}\.png$/);
    expect((await fetch(new URL(canonical,base))).status).toBe(404);
    await page.getByRole("combobox",{name:"Visibility for reference-edited.png"}).selectOption("unlisted");
    await expect(page.getByRole("status")).toHaveText("Visibility updated.");
    const delivered=await fetch(new URL(canonical,base));
    expect(delivered.status).toBe(200);
    expect(delivered.headers.get("content-type")).toBe("image/png");
    await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
    await page.getByRole("button",{name:"Copy Link",exact:true}).click();
    await expect(page.getByRole("status")).toHaveText("Image link copied.");
    expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(new URL(canonical,base).href);
    await page.getByRole("link", { name: "Split into screens" }).click();
    await expect(page.getByRole("img", { name: "Image split across the screen grid" })).toBeVisible();
    await expect(page).toHaveTitle("Multi-Screen Studio · Cinder Workshop");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Cinder Workshop" })).toBeVisible();
    await expect(page.locator(".ih-studio")).toHaveCSS("--ih-accent", "#7343B5");
    const mobileColumns = await page.locator(".ih-studio-layout").evaluate((element) => getComputedStyle(element).gridTemplateColumns);
    expect(mobileColumns.split(" ")).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await page.getByLabel("Open image", { exact: true }).setInputFiles({ name: "wall.png", mimeType: "image/png", buffer: image });
    await page.getByLabel("Screen width (px)").fill("32");
    await page.getByLabel("Screen height (px)").fill("32");
    await page.getByRole("button", { name: "Screen 2, row 1, column 2" }).click();
    const tile = await download(page, "Download screen");
    expect(tile.name).toBe("wall-r1-c2.png");
    expect(await centralPixel(tile.bytes)).toEqual([0, 255, 0]);

    const zip = await download(page, "Download all (ZIP)");
    expect(zip.name).toBe("wall-screens.zip");
    const files = unzipSync(zip.bytes);
    const manifest = JSON.parse(strFromU8(files["screen-layout.json"]));
    expect(manifest.screens.map(({ file }) => file)).toEqual(["wall-r1-c1.png", "wall-r1-c2.png", "wall-r2-c1.png", "wall-r2-c2.png"]);
    expect(await Promise.all(manifest.screens.map(({ file }) => centralPixel(files[file])))).toEqual([
      [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0],
    ]);
    await page.getByRole("button", { name: "Save screen", exact: true }).click();
    await expect(page.getByText("1 hosted screen", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Save all to library" }).click();
    await expect(page.getByText("4 hosted screens", { exact: true })).toBeVisible();
    const saved = await page.evaluate(async () => (await fetch("/api/images")).json());
    expect(saved.filter(({ name }) => name.startsWith("wall-"))).toHaveLength(4);

    await page.getByRole("link", { name: "Image Studio", exact: true }).click();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await page.getByRole("button", { name: "Open from library" }).click();
    const stored = saved.find(({ name }) => name === "wall-r1-c2.png");
    await page.getByRole("combobox", { name: "Library image", exact: true }).selectOption(stored.id);
    await expect(page.getByRole("img", { name: "Edited image preview" })).toBeVisible();
    await expect(page.getByText("wall-r1-c2.png", { exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "File format" }).selectOption("jpeg");
    const jpeg = await download(page, "Download image");
    expect(jpeg.name).toBe("wall-r1-c2-edited.jpg");
    expect((await sharp(jpeg.bytes).metadata()).format).toBe("jpeg");

    await page.getByLabel("Open image", { exact: true }).setInputFiles({
      name: "invalid.png", mimeType: "image/png", buffer: Buffer.from("invalid image"),
    });
    await expect(page.getByRole("alert")).toHaveText("Choose a PNG, JPEG, or WebP image.");
    await expect(page.getByRole("img", { name: "Edited image preview" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "File format" })).toHaveValue("jpeg");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
