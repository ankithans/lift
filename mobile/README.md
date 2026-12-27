# Lift for iOS, Android and the web (Exact)

Lift built with [Exact](https://github.com/expo/exact), Expo's all-platform framework: `app.contract` is the UI,
`app.ts` the data. It is the same account as lift.ankithans.com, over one live socket.

`mobile/AGENTS.md` is the working guide: the feature map, how it is put together, the rules and what enforces them.
`docs/launch/RUNBOOK.md` is how a store build is made; `docs/accounts.md` is signing in.

```sh
npm run gate                           # from the repository root: rules, build, every test
cd mobile
node tools/android.mjs --no-install    # APK (arm64); add --prod for production
bun exact.mjs ios                      # iOS Simulator .app
bun exact.mjs web                      # dev server
```

A build talks to the local stand-in unless `LIFT_CONVEX` names another deployment.
