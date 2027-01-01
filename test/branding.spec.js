import { expect, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.js";

test("the wizard and editor support portrait and landscape branding without a rebuild", async ({ page }) => {
  const directory = await mkdtemp(join(tmpdir(), "imagehost-ui-"));
  const setupToken = randomBytes(32).toString("hex");
  const service = createApp({ directory, setupToken, secureCookies: false });
  const server = service.app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await page.setViewportSize({ width: 1380, height: 900 });
    await page.goto(base);
    await expect(page).toHaveURL(base + "/setup");
    await page.getByLabel("Setup token").fill(setupToken);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Application name").fill("Field Office");
    await page.getByLabel("Application description").fill("Photography and reference images.");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Administrator email").fill("admin@example.test");
    await page.getByLabel("Administrator password").fill("correct office passphrase");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Public application base URL").fill("https://field.example.test");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Maximum image upload (MiB)").fill("5");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("5 MiB per upload")).toBeVisible();
    await page.getByRole("button", { name: "Complete setup" }).click();
    await expect(page).toHaveURL(base + "/login");
    await expect(page.getByText("Field Office", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Create an account" })).toHaveCount(0);
    await page.goto(base);
    await expect(page).toHaveURL(base + "/login");
    const guestRegistration = await page.request.post(base + "/api/register", {
      headers: { "X-ImageHost-Request": "1" },
      data: { email: "guest@example.test", password: "guest passphrase" },
    });
    expect(guestRegistration.status()).toBe(403);
    await page.getByLabel("Email", { exact: true }).fill("admin@example.test");
    await page.getByLabel("Password", { exact: true }).fill("correct office passphrase");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(base + "/dashboard");
    const workspaceNav = page.getByRole("navigation", { name: "Main navigation" });
    for (const label of ["My Library", "Image Studio", "Multi-Screen Studio", "Collections", "Shared with Me", "Organizations"]) {
      await expect(workspaceNav.getByRole("link", { name: label, exact: true })).toBeVisible();
    }
    await page.goto(base + "/admin/security");
    await expect(page.getByLabel("Public registration")).toBeVisible();
    await expect(page.getByLabel("Public galleries")).toBeVisible();
    await expect(page.getByLabel("Public landing page")).toHaveCount(0);
    await expect(page.getByLabel("Interactive demo")).toHaveCount(0);
    await expect(page.getByLabel("GitHub repository URL")).toHaveCount(0);
    await page.getByLabel("Public galleries").check();
    await page.getByRole("button", { name: "Save access settings" }).click();
    await expect(page.getByText("Application access settings saved.")).toBeVisible();
    expect(await (await page.request.get(base + "/api/site")).json()).toMatchObject({ galleries: true, landing: false, demo: false });
    await page.getByRole("link", { name: "Administration" }).click();
    await page.getByRole("link", { name: "Application Settings" }).click();
    await page.getByRole("main").getByRole("link", { name: "Branding" }).click();
    await expect(page.getByRole("heading", { name: "Branding" })).toBeVisible();
    await page.getByLabel("Application name").fill("Ridgeline");
    await page.getByLabel("Browser tab title").fill("Ridgeline workspace");
    await page.getByLabel("Primary accent color", { exact: true }).fill("#2040A5");
    await page.getByRole("radio", { name: "Dark" }).check();
    await page.getByRole("switch", { name: /Show M44/ }).uncheck();
    await page.getByLabel("Sign-in heading").fill("Ridgeline sign in");
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#2040a5"/></svg>');
    await page.getByLabel("Application logo", { exact: true }).setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: svg });
    await page.getByLabel("Browser favicon", { exact: true }).setInputFiles({ name: "favicon.svg", mimeType: "image/svg+xml", buffer: svg });
    await expect(page.locator(".ih-mini-brand .ih-mini-full-logo")).toHaveAttribute("alt", "Ridgeline");
    await expect(page.locator(".ih-mini-brand strong")).toHaveCount(0);
    await expect(page.locator(".ih-mini-brand .ih-mark")).toHaveCount(0);
    await page.getByRole("button", { name: "Portrait" }).click();
    await expect(page.locator(".ih-mini")).toHaveClass(/ih-mini-portrait/);
    await page.getByRole("button", { name: "Sign-in" }).click();
    await expect(page.locator(".ih-mini")).toContainText("Ridgeline sign in");
    await expect(page.locator(".ih-mini-brand .ih-mini-full-logo")).toHaveAttribute("alt", "Ridgeline");
    await expect(page.locator(".ih-mini-brand strong")).toHaveCount(0);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status")).toHaveText("Branding changes saved.");
    await expect(page).toHaveTitle("Branding · Ridgeline workspace");
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", /\/branding-assets\/[a-f0-9]{64}$/);
    await expect(page.locator('.ih-workspace-header .ih-brand-link .ih-full-brand-logo')).toHaveAttribute("src", /\/branding-assets\/[a-f0-9]{64}$/);
    await expect(page.locator('.ih-workspace-header .ih-brand-link strong')).toHaveCount(0);
    await expect(page.locator('.ih-workspace-header .ih-brand-link .ih-mark')).toHaveCount(0);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "Ridgeline");
    await expect(page.locator("html")).toHaveAttribute("data-ih-theme", "dark");
    await expect(page.locator(".ih-app")).toHaveCSS("--ih-accent", "#2040A5");
    await expect(page.locator(".ih-footer")).not.toContainText("Powered by");

    await page.getByLabel("Application name").fill("Unsaved draft");
    await page.getByRole("button", { name: "Cancel changes" }).click();
    await expect(page.getByLabel("Application name")).toHaveValue("Ridgeline");
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page.getByRole("link", { name: "Ridgeline" })).toBeVisible();
    await expect(page.locator(".ih-shell")).toHaveCSS("display", "grid");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    const rail = await page.getByRole("navigation", { name: "Main navigation" }).boundingBox();
    const workspace = await page.getByRole("main").boundingBox();
    expect(rail.y).toBeLessThan(workspace.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.getByRole("link", { name: "Ridgeline" })).toBeVisible();

    await page.goto(base + "/admin/application-settings/branding");
    await page.getByRole("button", { name: "Restore M44 defaults" }).click();
    await expect(page.getByLabel("Application name")).toHaveValue("M44 ImageHost");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status")).toHaveText("Branding changes saved.");
    await expect(page.locator(".ih-footer")).toContainText("Powered by M44 ImageHost");
    await expect(page.locator(".ih-workspace-header .ih-brand-link strong")).toHaveText("M44 ImageHost");
    await expect(page.locator(".ih-workspace-header .ih-brand-link .ih-full-brand-logo")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Software notices" })).toBeVisible();
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

