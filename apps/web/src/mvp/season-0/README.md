# Season 0 entry preview

From the repository root, run `SEASON_0_PREVIEW=true pnpm -F web dev --hostname 127.0.0.1`. Open `http://127.0.0.1:3001/season-0-preview`, or add `?preview=closed` to see the cutoff state. The page requires Next.js development mode, sample data and the devnet cluster. Next.js discovers the preview page only in development. The fixture uses an illustrative clock and resets on reload. Demo Wallet A supports the full flow. Demo Wallet B simulates a duplicate-wallet conflict at callback. The demo X provider exposes success, cancellation, failure, duplicate and unverified responses.

## VER-85 local HTTP integration

Set both `SEASON_0_PREVIEW=true` and `SEASON_0_REGISTRATION_HTTP=true` in development with sample data on devnet. Open `/season-0-preview` through a controlled loopback origin that serves the app and maps `/v1/season-0/registration` and its subpaths to the local registration backend. The HTTP mode accepts `localhost` or `127.0.0.1`. HTTP Connect X is disabled by default. Set `SEASON_0_REGISTRATION_X_FIXTURE=true` only when the loopback server implements the [VER-152](https://linear.app/verticalstrade/issue/VER-152) contract. The VER-148 handler ignores the request body and cannot enforce the wallet assertion. The default preview continues to use its in-memory wallets and mock X responses.

The HTTP mode uses a message-signing Solana wallet adapter. For local rehearsal use synthetic wallets and a synthetic X provider. The browser signs the exact UTF-8 challenge and posts its base58 signature. For the updated fixture, X start posts JSON `{expectedWallet}`. The server checks the wallet against the cookie session when creating the attempt. The browser uses one origin-scoped lock for proof and X start and checks the current session before sending the request. It follows only a same-origin fixture authorization URL. The local synthetic provider returns to the fixed, query-free `/season-0`. In loopback development, Next rewrites that URL to `/season-0-preview`. On return, the app restores a one-use tab hint and waits for the wallet adapter to reconnect. The address must match both the hint and the API's `provedWallet` before the entry or callback error appears. Changing wallets requires fresh proof. Only the backend sets or rotates the `__Host-verticals-season-0` cookie with `Path=/`, Secure, HttpOnly and SameSite=Lax. Registration requests and responses use `no-store` and suppress referrers.

[VER-148](https://linear.app/verticalstrade/issue/VER-148) defines the base wire contract. VER-152 owns the backend X-start change and blocks enabling it against the live backend. An exact Axum browser harness needs a local executable that mounts the opt-in registration router and provides a reachable synthetic authorization page. VER-77 owns durable storage, VER-147 owns provider credentials, and VER-87 owns rollout and the browser-facing callback URI.

## VER-86 standings preview

Use the leaderboard and entrant selectors in Season Standings. Direct fixture links accept `?board=empty|loading|delayed|held|paused|cutoff-changed` and `?entrant=open-positions|closed-positions|not-registered|registration-closed`. For example, `?board=held&entrant=open-positions#season-standings` shows scores withheld in both panels with known pending activity in the entrant panel. Omit `entrant` for the spectator view. These choices exercise local server-rendered responses and do not select a real account or submit trades.

The fixture follows the VER-79 reads `GET /v1/season-0/leaderboard` and `GET /v1/season-0/me/standing`. The responses carry signed integer base-unit strings (six decimals), Unix millisecond update time and a decimal-string slot. The renderer formats the supplied amounts without rounding or recomputing total PnL. Lag and score status are independent. The held private response has null rank and score and preserves known pending events by signature and event index. Pause and cutoff notices and the position labels are preview configuration. Live position labels would need a separate position-data source. Activity shows the returned event index and state. Market and action details would need a separate activity-data source.

### Local HTTP standings

Start the development preview from the repository root.

```sh
SEASON_0_PREVIEW=true SEASON_0_STANDINGS_HTTP=true pnpm -F web dev --hostname 127.0.0.1
```

Use a loopback origin serving `/season-0-preview` and the two standings GET routes documented in the [backend integration contract](https://github.com/verticals-org/verticals/blob/46b01d845eeeeccca8b7297017937976d227d4a2/services/api/src/season_0/README.md). The HTTP standings flag is independent of registration HTTP. For the default server-rendered fixtures, run `SEASON_0_PREVIEW=true pnpm -F web dev --hostname 127.0.0.1` with the standings flag unset.

The leaderboard request omits cookies and the wallet header. Enter the selected wallet's canonical base58 address in **Standings wallet address**. **Read my result** sends one `X-Season-0-Expected-Wallet` header with that address and the same-origin session cookie. The selection stays out of URLs and storage. A 401 clears the result and asks for proof of the selected wallet. Changing the address or starting another read clears the panel and cancels the earlier request.

The disposable browser fixture maps synthetic session A to `11111111111111111111111111111111` and B to `SysvarRent111111111111111111111111111111111`. **Use demo session A** and **Use demo session B** clear the result and call the fixture-only `POST /__season-0-fixture/session/a` or `/b` to rotate the synthetic HttpOnly cookie. Select the matching address separately. Reads stay disabled during rotation or after a failed switch. Hiding the result or leaving the tab discards it and cancels a pending read. The API's private 401 and 404 responses are bodyless. The query selectors and position labels apply to the server-rendered fixture mode.

With a loopback Next dev server running, run `node apps/web/scripts/season-0-standings.browser.mjs http://127.0.0.1:3001` from the repository root with Playwright and its Firefox browser available. `PLAYWRIGHT_MODULE` accepts an installed Playwright module path. The test starts and closes a disposable same-origin HTTP fixture, uses a fresh browser context and blocks external page requests. Append `default` with the HTTP flag unset to check the server-rendered fixture mode.

The backend integration router verifies the selection against the proved session and serves the immutable snapshot. Registration-only runtime leaves standings unmounted. Live integration needs a production standings mount, a refreshed scoring snapshot and a same-origin HTTPS proxy that forwards the private header and cookie without logging either value. Live incident policy and the schedule and exact tie rules remain policy inputs. The cutoff valuation line stays a placeholder for VER-76.

## VER-86 local campaign trade fixture

Start the development preview on loopback.

```sh
SEASON_0_PREVIEW=true SEASON_0_CAMPAIGN_TRADE_HTTP=true pnpm -F web dev --hostname 127.0.0.1
```

The opt-in panel uses a synthetic two-vertical receipt market, demo wallets, and the usual Test USD input format. It posts to the ordinary Test USD quote route without cookies, then submits the quote's opaque `quote_id`, the selected `owner`, and `priority` to the [VER-159 campaign build route](https://github.com/verticals-org/verticals/blob/9f920494896475bf6d082d0a3e6808ab9125c801/ops/devnet/season-0.md#offline-campaign-trade-admission-ver-159). The loopback origin must serve both routes. The build sends the same-origin registration cookie, and the browser supplies the Origin checked by the backend. Each submission requests an unsigned build only.

With Next dev running, invoke `node apps/web/scripts/season-0-standings.browser.mjs http://127.0.0.1:3001 campaign` from the root using the Firefox fixture setup above. The disposable fixture supplies inert quote tokens and unsigned response bytes. It checks paused, cutoff, funding refusal, mismatched wallet, unmounted route, and eligible buy and sell responses. It asserts the two exact requests and rejects ordinary-build fallback. The default preview omits the panel.

Actual activation, funded wallets, and deployed same-origin forwarding remain in VER-87.

## Production registration on Vercel

The production page is `https://app.verticals.trade/season-0`. The Vercel app serves it, and its route handler (`src/app/v1/season-0/registration/[[...action]]/route.ts`) forwards the five registration routes to the registration API: status, wallet challenge, wallet proof, bound X start and the X callback at `https://app.verticals.trade/v1/season-0/registration/x/callback` ([VER-177](https://linear.app/verticalstrade/issue/VER-177)).

The page and the routes answer 404 unless all three settings are present on the deployment:

- `SEASON_0_REGISTRATION_ENABLED=true`.
- `SEASON_0_REGISTRATION_UPSTREAM`, the HTTPS origin of the registration API: `https://api-devnet.verticals.trade` on devnet. The app never falls back to the market API URL.
- `SEASON_0_REGISTRATION_TOKEN`, the 64-hex bearer token the API's private listener checks. It is server only. Mark it Sensitive and scope it to the deployment that serves `app.verticals.trade`, never to every preview.

Varlock resolves these settings when the app builds, and the deployed server reads that copy. So the build must see all three: `turbo.json` passes them to the build. A setting changed on Vercel takes effect at the next deployment. The upstream is not sensitive in `.env.schema`, because it is the public API origin and varlock's leak check would flag the pages that print it. The token stays sensitive, so the build fails if it ever reaches a static file or prerendered page.

The page also answers 404 on any host other than `app.verticals.trade`.

The forwarder (`forward-registration.ts`) checks the method, path, body, exact `Origin`, the one registration cookie and the callback query before any upstream call. It sends upstream only:

- `Authorization: Bearer <token>`.
- `X-VX-Client-IP`, from the `x-real-ip` that Vercel sets. The API uses it for per-client rate limits. A caller's own `X-VX-Client-IP` is dropped.
- The `__Host-verticals-season-0` cookie, the JSON body and `Origin` on POSTs.

It returns only the registration `Set-Cookie`, JSON responses and, for the callback, a query-free 303 to `/season-0`. Responses carry `no-store` and `no-referrer`. The callback query, bounded to 4096 bytes, passes one `state` and exactly one `code` or `error` upstream and discards `error_description` and `error_uri`. Next parses the query and re-encodes it as form data before the handler runs. The API reads it as form data too, so it gets the same values. A query already in that form, such as the API's UUID `state` and X's alphanumeric `code`, arrives byte for byte. Characters such as `~` or `%2A` arrive re-encoded. The forwarder uses `node:https` rather than fetch, so redirects are not followed and the query stays out of Next's fetch tracing. Next's own request log ignores the registration paths. Vercel's platform logs may still record the callback query; the code is single-use and bound to a PKCE verifier that stays in the API.

`GEO_BLOCK` stays a setting. With `false`, nobody is blocked. With `true`, visitors Vercel places in the United States get the unavailable notice on the page and 403 from the routes.

The operator switch is the API's pause (`SEASON_0_REGISTRATION_PAUSED`). While paused the API reports the window as closed, and the page shows "Registration is paused. Check the Verticals X account for updates." until `closesAt`, then the closed copy. Keep the API paused until the rehearsal or the recorded go. Funding and trading have separate release gates.
