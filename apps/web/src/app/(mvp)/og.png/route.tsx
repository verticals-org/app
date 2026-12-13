import { discoverImage } from "@/mvp/og";

export const dynamic = "force-static";

export function GET() {
  return discoverImage();
}
