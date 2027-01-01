const MICHAEL_EMAIL = "michael@wilsoncapitallp.com";

export type HubAlertAction = "added" | "updated" | "checked_off" | "court_changed" | "note_added";

export type HubAlertPayload = {
  actor: string;
  actorEmail: string;
  action: HubAlertAction;
  project: string;
  title: string;
  court: string;
  dueDate: string;
  critical?: boolean;
  timestamp: string;
};

function configuredWebhookUrl(): string | null {
  const raw = process.env.HUB_ALERT_WEBHOOK_URL?.trim() ?? "";
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export async function notifyHubAlert(payload: Omit<HubAlertPayload, "timestamp"> & { timestamp?: string }): Promise<void> {
  const secret = process.env.HUB_ALERT_WEBHOOK_SECRET?.trim() ?? "";
  const url = configuredWebhookUrl();
  if (!secret || !url) return;

  const actorEmail = payload.actorEmail.trim();
  if (actorEmail.toLowerCase() === MICHAEL_EMAIL) return;

  const body: HubAlertPayload = {
    actor: payload.actor,
    actorEmail,
    action: payload.action,
    project: payload.project,
    title: payload.title,
    court: payload.court,
    dueDate: payload.dueDate,
    critical: Boolean(payload.critical),
    timestamp: payload.timestamp || new Date().toISOString(),
  };

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) {
      console.error("Hub alert webhook failed", response.status);
    }
  } catch (error) {
    console.error("Hub alert webhook error", error instanceof Error ? error.message : "unknown error");
  }
}
