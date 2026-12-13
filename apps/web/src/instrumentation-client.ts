// PostHog product analytics: pageviews and autocapture; session replay follows the project
// setting. Only the live verticals.trade hosts send events, so local dev and Vercel previews stay
// out of the data. Elements that show a wallet's address, balance or transactions carry
// `ph-no-capture`.
// The project key is public: PostHog keys that start with phc_ are meant to ship in the browser.
import posthog from "posthog-js";

const host = location.hostname;
if (host === "verticals.trade" || host.endsWith(".verticals.trade")) {
  posthog.init("phc_wo7CUe3Gps6KCSxQECRBH6kzvKPJMwAWiyai6jLFcJQT", {
    api_host: "https://us.i.posthog.com",
    defaults: "2026-08-30",
  });
}
