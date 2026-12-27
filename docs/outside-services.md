# Outside services: what the code cannot tell you

Set up in October 2026. Check a provider's dashboard before relying on a line here. Accounts, ids and secrets are not
written here: the repository is public.

- **Spotify is in development mode.** Only people on the app's allowlist can connect (Spotify's limit was 5), so anyone
  else who tries is refused. Playing music needs Spotify Premium; without it people can browse and open links.
- **The YouTube player is smaller than YouTube allows.** YouTube asks for at least 200 × 200 px; Lift's player is
  56 × 32 beside the workout and 96 × 54 over a sheet. This risk was accepted on purpose. It played in Chrome on a
  computer, which does not show that YouTube permits it on other devices or later.
- **The YouTube player must stay visible**, and pauses when the page goes to the background: YouTube forbids hidden and
  background players. YouTube Premium does not change that inside Lift.
- **YouTube is a separate Google consent** (`youtube.readonly`), never part of signing in. Google has not verified that
  scope, so people see a warning first.
- **Google sign-in** uses the web client "Lift web" and is published ("In production"). Its origins are
  `https://lift.ankithans.com` and `http://localhost:3000`; its redirect is `/api/auth/callback/google` on each Convex
  deployment's `.site` address. Google accepts each deployment's own domain, not `convex.site`. The consent screen needs
  `/privacy` and `/terms` to stay public.
- **WHOOP, Spotify and YouTube** redirect to `/<provider>/callback` on the Convex `.site` address. Development and
  production are connected separately. WHOOP signs its webhooks with the app's client secret.
- **Keys on both Convex deployments:** `WHOOP_`, `SPOTIFY_` and `YOUTUBE_` each with `CLIENT_ID`, `CLIENT_SECRET`,
  `REDIRECT_URI` and `APP_URL`, and `WHOOP_WEBHOOK_SECRET`.
- **Deploy keys:** Convex has `lift-prod` and `lift-dev`; Cloudflare has the token `lift-deploy`, limited to this site.
- **On Ankit's Mac:** `~/.config/lift/secrets.env` holds the deploy keys and Google's. The Keychain has
  `whoop-lift-client-id`, `spotify-lift-client-id` and `youtube-lift-client-id`, and the same names with `-secret`
  in place of `-id`.
