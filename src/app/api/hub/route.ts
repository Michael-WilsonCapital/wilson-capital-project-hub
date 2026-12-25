import { readSnapshot } from "@/lib/hub";
import { json, requireHubViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const viewer = await requireHubViewer(request);
  if (!viewer.ok) return viewer.response;
  const snapshot = await readSnapshot(viewer.scope, viewer.viewer);
  return json(snapshot);
}
