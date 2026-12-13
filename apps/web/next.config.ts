import { varlockNextConfigPlugin } from "@varlock/nextjs-integration/plugin";

const withVarlock = varlockNextConfigPlugin();
import type { NextConfig } from "next";

import {
  registrationPage,
  registrationPath,
  registrationPrivacyHeaders,
} from "./src/mvp/season-0/registration-paths.ts";
import { withPwa } from "./pwa.config.ts";

const nextConfig: NextConfig = {
  // Private fixture pages must stay out of the production route graph and client chunks.
  ...(process.env.NODE_ENV === "development"
    ? { pageExtensions: ["preview.tsx", "tsx", "ts", "jsx", "js"] }
    : {}),
  async headers() {
    const headers = Object.entries(registrationPrivacyHeaders).map(([key, value]) => ({
      key,
      value,
    }));
    return [registrationPage, `${registrationPath}/:path*`].map((source) => ({ source, headers }));
  },
  logging: {
    incomingRequests: { ignore: [/^\/v1\/season-0\/registration(?:[/?]|$)/] },
  },
  typedRoutes: true,
  reactCompiler: true,
};

export default withVarlock(withPwa(nextConfig));
