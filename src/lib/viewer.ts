import { requireIdentity, requireTeamRole } from "../../cursor/identity";
import { roleFor, type HubRole } from "./access";
import type { DataScope, ViewerInfo } from "./types";

export async function requireHubViewer(request: Request): Promise<
  | { ok: true; name: string; email: string; sub: string; scope: DataScope; role: HubRole; viewer: ViewerInfo }
  | { ok: false; response: Response }
> {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return { ok: false, response: identity };

  if (identity.kind === "person" || identity.kind === "key") {
    if (identity.appVisibility === "team") {
      const allowed = requireTeamRole(identity, ["admin", "member", "service"]);
      if (allowed instanceof Response) return { ok: false, response: allowed };
    }
  }

  const email = identity.kind === "person" ? identity.email : "";
  const name =
    identity.kind === "key"
      ? identity.name || "Team service"
      : identity.name || email || "Team member";

  const scope: DataScope = identity.stage === "preview" ? "preview" : "production";
  const role = await roleFor(scope, email, identity.simulated);

  return {
    ok: true,
    name,
    email,
    sub: identity.sub,
    scope,
    role,
    viewer: { name, email, simulated: identity.simulated, role },
  };
}

export function forbidWrite(role: HubRole): Response | null {
  if (role === "Partner") return json({ error: "This account can view the hub, but cannot change it." }, 403);
  return null;
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}
