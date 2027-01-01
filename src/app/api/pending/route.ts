import { POST as createTask } from "../tasks/route";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return createTask(request);
}
