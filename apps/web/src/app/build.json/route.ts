import { ENV } from "@/env";

// The id of the build deployed now, which an open tab compares with its own (src/mvp/release.ts).
// Prerendered: the answer is a file of the deployment that serves it, written by the build that put
// the same id in the page, so a read runs no function and reads no API. The dot in the path keeps
// the proxy off it (src/proxy.ts).
export const dynamic = "force-static";

export function GET() {
  return Response.json({ id: ENV.BUILD_ID });
}
