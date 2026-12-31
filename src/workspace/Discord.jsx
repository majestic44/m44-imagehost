import { api } from "../api.js";
import { Field, Link, Status, useMutation, useResource } from "./common.jsx";

const messages = {
  unavailable: "Discord sign-in is unavailable at this address.",
  expired: "This Discord request expired or was already used. Start again.",
  cancelled: "Discord authorization was cancelled.",
  invalid: "Discord authorization could not be verified. Start again.",
  provider: "ImageHost could not complete authorization with Discord. Try again.",
  inactive: "This ImageHost account is unavailable. Contact your administrator.",
  closed: "Registration is closed. Existing members can sign in and connect Discord from Account Settings.",
  email: "Verify your email address in Discord, then try again.",
  existing: "An ImageHost account already uses this email. Sign in with your password and connect Discord from Account Settings.",
  linked: "This Discord account or ImageHost account already has a connection.",
  connected: "Discord is connected to your ImageHost account.",
};

function DiscordResult() {
  const status = new URLSearchParams(window.location.search).get("discord");
  if (!Object.hasOwn(messages, status)) return null;
  return status === "connected" ? <Status notice={messages[status]} /> : <Status error={messages[status]} />;
}

export function DiscordSignIn() {
  const options = useResource("/api/auth/discord");
  return <>
    <DiscordResult />
    {options.value?.enabled && <Link to="/auth/discord/start" className="ih-button ih-secondary">Continue with Discord</Link>}
  </>;
}

export function DiscordAccount() {
  const account = useResource("/api/account/discord");
  const mutation = useMutation();
  return <>
    <DiscordResult />
    {(account.value?.enabled || account.value?.linked) && <form className="ih-card ih-form-card" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const password = new FormData(form).get("discordPassword");
      const disconnect = account.value.linked;
      mutation.run(async () => {
        const response = await api("/api/account/discord", { method: disconnect ? "DELETE" : "POST", data: { password } });
        form.reset();
        if (disconnect) await account.reload();
        else window.location.assign(response.url);
      }, disconnect ? "Discord disconnected." : "");
    }}>
      <h2>Discord account</h2>
      <p>{account.value.linked ? "Discord is connected. To disconnect it, confirm your ImageHost password." :
        "Connect Discord to sign in to this existing account."}</p>
      <Field label="ImageHost password" name="discordPassword" type="password" autoComplete="current-password" required maxLength={256} />
      <button className="ih-button ih-secondary" disabled={mutation.busy}>
        {account.value.linked ? "Disconnect Discord" : "Connect Discord"}
      </button>
      <Status {...mutation.status} />
    </form>}
  </>;
}

export function DiscordSettings() {
  const settings = useResource("/api/admin/discord");
  const mutation = useMutation();
  if (!settings.value) return <Status error={settings.error} />;
  return <form className="ih-card ih-form-card" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    mutation.run(async () => {
      const next = await api("/api/admin/discord", {
        method: "PUT", data: { enabled: form.has("enabled"), clientId: form.get("clientId").trim() },
      });
      settings.set(next);
    }, "Discord settings saved.");
  }}>
    <h2>Discord sign-in</h2>
    <p>Allow members to sign in with Discord. New accounts follow your public registration setting.</p>
    <label className="ih-inline"><input type="checkbox" name="enabled" defaultChecked={settings.value.enabled} /> Enable Discord</label>
    <Field label="Discord Application ID" name="clientId" inputMode="numeric" pattern="[0-9]{17,20}"
      maxLength={20} defaultValue={settings.value.clientId} />
    {settings.value.callback ? <Field label="Discord redirect URL"><input readOnly value={settings.value.callback} /></Field> :
      <p className="ih-muted">Set the public HTTPS application URL in Branding before enabling Discord.</p>}
    <p className="ih-muted">Add the redirect URL under OAuth2 in the Discord Developer Portal.</p>
    <button className="ih-button ih-primary" disabled={mutation.busy}>Save Discord settings</button>
    <Status {...mutation.status} />
  </form>;
}
