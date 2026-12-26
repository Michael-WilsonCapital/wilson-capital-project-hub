import { sql } from "./db";
import type { DataScope } from "./types";

export type HubRole = "Admin" | "Editor" | "Partner";

const ADMIN_EMAILS = new Set(["michael@wilsoncapitallp.com", "taylor@wilsoncapitallp.com"]);

export async function ensureDefaultRoles(scope: DataScope): Promise<void> {
  for (const email of ADMIN_EMAILS) {
    await sql(
      `insert into hub_roles (scope, email, role, updated_by)
       values ($1, $2, 'Admin', 'Seed')
       on conflict do nothing`,
      [scope, email],
    );
  }
}

export async function roleFor(scope: DataScope, email: string, simulated: boolean): Promise<HubRole> {
  await ensureDefaultRoles(scope);
  if (simulated) return "Admin";
  const normalized = email.trim().toLowerCase();
  if (!normalized) return "Editor";
  const rows = await sql<{ role: string }>("select role from hub_roles where scope = $1 and email = $2", [scope, normalized]);
  const role = rows[0]?.role;
  if (role === "Admin" || role === "Editor" || role === "Partner") return role;
  if (ADMIN_EMAILS.has(normalized)) return "Admin";
  return "Editor";
}

export function canWrite(role: HubRole): boolean {
  return role === "Admin" || role === "Editor";
}
