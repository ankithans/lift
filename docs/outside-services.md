# Outside services: what the code cannot tell you

Set up in October 2026. Check a provider's dashboard before relying on a line here. Accounts, ids and secrets are not
written here: the repository is public.

- **Spotify is in development mode.** Only people on the app's allowlist can connect (Spotify's limit was 5), so anyone
  else who tries is refused. Playing music needs Spotify Premium; without it people can browse and open links.
  The app has the Web API and the Web Playback SDK turned on. Its editor has no privacy-policy field, so the
  `/privacy` link stands in the description. Since Spotify's February 2026 changes `product` may be missing from `/me`,
  and the songs of a playlist the person does not own may be refused.
- **The YouTube player is smaller than YouTube allows.** YouTube asks for at least 200 × 200 px; Lift's is
  56 × 32 beside the workout and 96 × 54 over a sheet on the web, and 64 × 36 beside the workout in the phone app
  (full width in its sheet). This risk was accepted on purpose. It played in Chrome on a
  computer, which does not show that YouTube permits it on other devices or later.
- **The YouTube player must stay visible**, and pauses when the page goes to the background: YouTube forbids hidden and
  background players. YouTube Premium does not change that inside Lift.
- **YouTube is a separate Google consent** (`youtube.readonly`), never part of signing in. Google has not verified that
  scope, so people see a warning first. It uses the same web client as Google sign-in, "Lift web", and that Google Cloud
  project needs the YouTube Data API v3 turned on.
- **Google sign-in** uses the web client "Lift web" and is published ("In production"). Its origins are
  `https://lift.ankithans.com` and `http://localhost:3000`; its redirect is `/api/auth/callback/google`, set up on
  each Convex deployment's `.site` address. When `CUSTOM_AUTH_SITE_URL` is set, it is on that site instead, which passes
  the request on (`src/routes/api/auth/$.ts`). Google accepts each deployment's own domain, not `convex.site`. The
  consent screen needs `/privacy` and `/terms` to stay public. Google's optional brand check was not asked for. Apple,
  and Google on Android: `docs/accounts.md`.
- **WHOOP, Spotify and YouTube** redirect to `/<provider>/callback` on the Convex `.site` address. Development and
  production are connected separately. The WHOOP app, "Lift", has both callbacks but only production's webhook,
  `/whoop/webhook`. WHOOP signs its webhooks with the app's client secret.
- **Keys on both Convex deployments:** `WHOOP_`, `SPOTIFY_` and `YOUTUBE_` each with `CLIENT_ID`, `CLIENT_SECRET`,
  `REDIRECT_URI` and `APP_URL`, and `WHOOP_WEBHOOK_SECRET`.
- **Deploy keys:** Convex has `lift-prod` and `lift-dev`. They can deploy, and read and write environment variables; they
  cannot read logs or data, or run internal functions. Cloudflare has the token `lift-deploy`: Workers Scripts Edit on
  one account, and Workers Routes Edit and Zone DNS Edit on `ankithans.com` only.
- **On Ankit's Mac:** `~/.config/lift/secrets.env` holds `ADMIN_SECRET`, `CONVEX_DEPLOY_KEY_`, `CONVEX_URL_` and
  `CONVEX_SITE_URL_` each with `PROD` and `DEV`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID`,
  `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`. The Keychain has `whoop-lift-client-id`, `spotify-lift-client-id` and
  `youtube-lift-client-id`, the same names with `-secret` in place of `-id`, and `lift-music-dev-admin`, the development
  admin secret.
