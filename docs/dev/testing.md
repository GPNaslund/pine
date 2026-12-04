# Test harnesses, stand-ins and environment flags

For contributors. Ground rules for what to test (and what not to test) live in [TESTS.md](../../TESTS.md); the quick summary lives in [AGENTS.md](../../AGENTS.md). This file holds the stand-ins, test-only environment variables and per-subsystem harness details.

- [`TESTS.md`](TESTS.md) is the ground rules for every test. Read it before writing or reviewing one.
  In short: test at the lowest place that holds the behaviour (a function; pine through `harness()`;
  the app's page through its store with `openPage()`, without a window), and start the real app only
  for the short list of things that exist nowhere else. Assert on state the code owns, on data the
  test supplied and on established invariants, never on pixels, layout or UI copy. No test needs
  another test, none assumes one system, none waits for the computer.
- Every test builds its own home in a temp folder with `harness()` and talks to the scripted
  model server from `baseline/tests/mock.mjs`. A prompt containing `<<MOCK {"steps":[...]}>>`
  scripts the model's next replies; `@@REF:name@@` refers to `mock.state.scripts[name]` (use it
  for child agents). Without a directive the model echoes.
- Do not put `>>` inside a directive (use `tee` instead of `>>` in shell commands); the directive
  ends at the first `>>`.
- Keep tests fast: no sleeps above a few hundred milliseconds, no network, no real model. Time
  limits accept fractions (`taskTimeoutSec: 0.25`).
- Where steps of several scripted runs have to come in an order, say so with `until` on a step
  (a function: the mock answers the step when it returns true), not with `delayMs`: a delay that
  is long enough on an idle machine is not on a busy one, and test files run side by side.
- Test files run in parallel. Use port 0 and temp folders; never a fixed port or a shared path.
- UI tests type, click (`term.click(x, y)`) and drop files (`term.paste(path)`) on `FakeTerminal`
  and assert on `app.screen()`. Send keys one at a time
  (`term.type("text")` does) and wait with `sees()`, not with sleeps.
- `pine init` downloads the browser. A test that runs it sets `PINE_SKIP_DOWNLOADS=1` (see
  `test/cli.test.ts`); the variable exists for tests only and is not a user option.
- A browser sign-in to a model provider cannot happen in a test. The daemon of one of the app's
  tests is given `PINE_LOGIN_STAND_IN=<file>` instead (`browserStandIn` in `src/owner.ts`, for tests
  only, not a user option): it shows a page and a device code, and once the test writes a key into
  that file it stores it through pi's own sign-in with a key (`desktop/test/page/setup.test.ts`).
- What answers on the usual ports of this computer (`GET /models/local`, `lookAround` in
  `src/models.ts`) is asked of stand-ins on port 0: `PINE_LOCAL_PORTS=8080=<port>,8090=<port>,...`
  (for tests only, not a user option) moves each usual port it names, and a usual port it does not
  name is not asked, so a test never reaches a model server of the developer's
  (`test/local-models.test.ts`, `desktop/test/page/setup.test.ts`).
- `npm test` passes `--test-force-exit`, so a leaked handle cannot hang the run; a test that
  fails must still not leave a daemon behind (see the `after` hooks in `test/support/harness.ts`).
- The source types are tested on stand-ins that run on any system and need no network: a web
  server whose answers the test changes (`test/watch.test.ts`, `test/feeds.test.ts`), a
  WebSocket server written by hand (`test/support/ws.ts`), scripted IMAP, SMTP, Modbus and
  camera servers on a loopback port, hand-made DNS packets, and for `system` a script in place
  of its helper (`standIn`). A source in a test's configuration may look more often than a
  model is allowed to set (`every: "40ms"`): the limit is in `plan()`, which a configuration
  file does not pass through. The `live:` test in `test/system.test.ts` builds the real helper.
- App control is tested on a stand-in for its helper (`FAKE_HELPER` in `test/computer.test.ts`),
  a script that speaks the helper's protocol and runs on any system; the server's `helper`
  option names it. No test in the ordinary suite touches a real app or needs macOS. The `live:`
  tests build the real helper and drive its own demo window (`--demo`), which needs no grant.
- Voice input is tested on a stand-in for its helper (`standIn` in `test/voice.test.ts`), a
  script that writes the helper's lines and runs on any system; the `voice` option of the UI
  names it. What is not macOS is tested by handing the UI `voiceTools("linux")`. Only the
  `live:` test builds the real helper, and it reads a recording, not the microphone.
- A model call pine makes itself, without tools (the judge of goal mode), is scripted with the
  mock's `withoutTools` option: see `judged()` in `test/goals.test.ts`.
- A swarm's lead is scripted by round: its job names a script (`@@REF:lead@@`) whose steps a getter
  picks by the round the swarm is in, and the check pine posts, which quotes the job and so finds
  the same script, is told apart by how its task begins: see `swarm()` in `test/swarm.test.ts`. The
  same way a check and the work it checks are told apart in `test/boards.test.ts` (the check's
  own words name a script of their own, which comes first in its task).
- What pine tells or asks at a start (`src/notices.ts`) goes by the computer it runs on: is the browser build
  here, is there a browser for the extension. So a pine in `harness()` has nothing to ask (`notices` of the
  spec turns the real facts on, for a test about exactly that), and looks for the owner's browsers in an account
  that has none. A test about a notice hands the list its own facts (`pine.notices.facts`), as
  `test/notices.test.ts` and the notice test in `test/tui.test.ts` do.
- pine's own question for what a call needs outside the sandbox (`security.askAccess`) is off in
  `harness()`, so that a test about the sandbox meets the sandbox and not a question. The tests
  about it (`test/access.test.ts`) turn it on, set `HOME` to a folder of their own for "the
  owner's files", and say what "the system reports" through a stand-in for the log (`standIn`).
- What pine does with a llama.cpp server (slots, filling idle ones, files for conversations that left their
  slot) is tested on the mock: `props` is what the server says about itself at `/props`, a request that
  is not streamed is answered in one piece, and with `slotFiles` it writes and reads slot files
  (`state.slotActions`). The `live:` test at the end of `test/live.test.ts` asserts the same on a real
  server (`PINE_LIVE_URL`), by the tokens the server says it read and kept.
- The desktop app has its own tests in `desktop/test/`, run by `npm run desktop:test` and not
  by `npm test`, in two kinds that are told apart by where a file lies (TESTS.md, "Where a test goes").
  - `desktop/test/*.test.ts` and `desktop/test/page/*.test.ts` start no app. The first are modules of
    the main process and of the page under plain Node. The second are the page's behaviour: its real
    store (`desktop/src/model.ts`) and what it drives, on a real pine of the test's own, through
    `openPage()` in `desktop/test/support/page.ts`. The bridge there is made of the module the main
    process makes its calls with (`desktop/electron/daemon.ts`); what Vite would build in is stood in
    for by `desktop/test/support/page-hooks.mjs` (the one component the store imports, `import.meta.env`),
    which also gives every page a copy of the page's modules of its own, so that no test shares a store
    with another. A test calls the store method a click would call and reads the store. What the page
    does belongs here, whatever it looks like: a new behaviour of the page gets a test of this kind, and
    where the behaviour sits in a component it is moved into the store first.
  - `desktop/test/app/*.test.ts` start the real app (Electron, driven by Playwright through its
    window), and are few on purpose: the app from end to end once (`start.test.ts`), what the main
    process does with a pine (`attach.test.ts`, `restart.test.ts`, `prefs.test.ts`, `self-update.test.ts`)
    and the security boundaries only the real renderer has (`outside-content.test.ts`,
    `view-frame.test.ts`). Each test starts an app, a home and a pine of its own with `startApp()` in
    `desktop/test/support/app.ts` and closes them: no test follows another in one window. A new file
    there says at its top why the real app is needed.
  The app is started only through `launchApp` (which `startApp` uses): the build of the run, never
  `desktop/dist`, and without a screen (`PINE_DESKTOP_HEADLESS`, for tests only: `electron/main.ts`
  makes the window and never shows it, and the page goes on drawing as in a window in front), so a
  run can be left alone on a computer that is being used, and nothing the owner does there reaches a
  test. It also notes what the app would do in the owner's own session instead of doing it (`quiet`:
  a notification, the clipboard, an address opened in the browser, a file shown in the Finder, open
  at login, a dialog of the system's), in `globalThis.quiet` of the main process; a test about one of
  them replaces it again. A new thing the main process does outside its window goes into `quiet`.
  The runner (`desktop/scripts/test.mjs`) builds the app only when a file of `test/app` is asked for,
  gives a run a temp folder of its own (`TMPDIR`), ends what a test left running and removes the
  folder, and runs a file with a failure again, alone: a wait that ran out on a busy computer passes
  then and is named, a broken test fails twice. A test that waits for a daemon, or for one to be
  gone, asks `/overview` with the test home's token (`desktop/test/support/daemon.ts`), never
  `/health`, which any daemon answers: runs of several checkouts start daemons side by side. What a
  menu item does is sent as the menu sends it (`menu()` of what `startApp` returns): keys typed into
  the page do not reach the system's menus. The `live:` test in `desktop/test/app/voice-live.test.ts`
  (`PINE_LIVE=1`) puts the real voice helper behind the app, listening to a recording.
  Nothing tests how the window looks. After a change to the page, look at it (the app, or the
  preview and Storybook); after a change to the frame (`[-webkit-app-region:drag]` and
  `[-webkit-app-region:no-drag]`, written on the parts of `src/App.tsx` that carry them: `TitleBar`,
  `Sidebar` and `Gate`; the side panel's sheet in a narrow window, in `src/CodePanel.tsx`, whose
  header lies under the Mac window buttons and over the title bar's drag area; the window's options
  in `electron/main.ts`: `titleBarStyle`, `trafficLightPosition`, `vibrancy`), look at it once in
  light and dark, with the side panel open in a window narrower than 1024 pixels too.
- What the view costs is measured by `desktop/test/app/view-perf.test.ts`, skipped unless `PINE_PERF=1`: the app's
  CPU as the system counts it (`top`, its own processes, not its pine) with the view's panel closed, open
  at rest, open while three agents work and open with the window behind, and the frames the view draws.
  The window has to be in front to measure the view as it draws in front. Run it after a change to how a
  view is drawn or fed (`desktop/src/View.tsx`, `view-state.ts`, `examples/home/views/office.ts`, `workshop.ts`, `overview.ts`).
- Whether there is a newer app (`desktop/electron/updates.ts`) is asked of a stand-in for GitHub
  on a loopback port, without a window, in `desktop/test/updates.test.ts` (the app is told where to
  ask by `PINE_DESKTOP_RELEASES`, for tests only: an app from a checkout asks nobody).
  No test reaches GitHub, and what would open in a browser is noted instead (`shell.openExternal`).
  The app's own update (`desktop/electron/updater.ts`) runs on a stand-in for macOS's updater in
  `desktop/test/app/self-update.test.ts` (`PINE_DESKTOP_UPDATER`, for tests only: a folder with what it
  is to do and the calls it was given); a real install is tried by hand, from release N to N+1,
  with the feed and the zip on a stand-in for the release's downloads (`PINE_DESKTOP_DOWNLOADS`,
  for tests only, beside `PINE_DESKTOP_RELEASES`).
- The owner's own browser is tested without one (`test/chrome.test.ts`): the host on a stand-in for the
  extension (`fakeExtension`) with a socket in Playwright's place, the browser's framing through the real
  process, what is registered with the browsers in an account of the test's own (`account`; a daemon in a
  test takes `PINE_CHROME_ACCOUNT`, for tests only, so that no test writes into the owner's browsers), and
  the browser server's move there on its stand-in for Playwright (`test/browser.test.ts`). The `live:` test
  loads the real extension into the Chromium Playwright has, in a profile of its own without a window, with
  the real host started by that browser, and plays the owner's hand on the tab strip through the
  extension's own worker. Run it (`npm run test:live`) when you change `extension/`, `mcp/chrome.ts` or
  upgrade Playwright MCP. A real Chrome or Brave with the extension from a store is tried by hand.
  The app's tests start it with an account that has no browsers (`launchApp`), so that none finds or asks about
  the developer's. The question at the start about the extension is one of pine's notices (`src/notices.ts`): what
  the page's store does with the answer is tested in `desktop/test/page/notices.test.ts`, on an account of the
  test's own in which a Chrome lies (`PINE_CHROME_STORE`, for tests only, names another store page).
- The browser in the app's panel is tested without a browser: the relay on its stand-in for
  Playwright's server (`FAKE_BROWSER` in `test/browser.test.ts`, which also plays the owner's
  hand), the control API and the app on a stand-in for the browser's door (a file in the test
  home's `data/browser-view/` that names a server of the test's own). The `live:` test in
  `desktop/test/app/browser-live.test.ts` (`PINE_LIVE=1`) puts the real browser behind the real
  app, on a page of its own on the loopback.
- The terminal beside a conversation is tested without a window on a real pseudo-terminal with
  `/bin/sh`, `/bin/bash` and `/bin/zsh` (`desktop/test/terminal.test.ts`: the shell hooks of
  `desktop/electron/shell-hooks.ts`, what a run reports, what a Run button refuses).
  `PINE_DESKTOP_SHELL` names the shell an app in a test starts (for tests only, like
  `PINE_DESKTOP_STILL_RUNNING_MS`); a shell named that way reads none of the developer's startup files.
- `pine` for a terminal (`desktop/electron/command.ts`) is tested without a window
  (`desktop/test/command.test.ts`), on folders of the test's own as the PATH and the home:
  no test writes into a folder of the real PATH, and none runs what asks for a password.
- Browser access is tested without a network. `desktop/test/access-*.test.ts` run the access host
  and its parts under plain Node, with an in-memory stream or the Worker's meeting module served on
  a loopback port, and `desktop/test/peer.test.ts` joins two peers on this computer by hand, with no
  STUN server. The owner's relay is tested on a TURN server in the test (`node-turn` on a loopback
  UDP port, `desktop/test/support/turn.ts`), with which two peers that offer nothing but relay
  candidates reserve addresses and pass bytes (which pair the library picks between two peers on one
  computer is its own choice: how a relay pair is named is tested on its own, `pathOfPair`). An app in a test can be given a stand-in host (`PINE_DESKTOP_ACCESS_STAND_IN`,
  for tests only, `desktop/electron/access/stand-in.ts`), which also switches the app to Chromium's
  mock keychain; Settings > Browser access in the real window has no test for now, its parts have theirs. `web/test/peer.test.ts` pairs the web bridge with the real access host. Real
  networks (cellular, carrier NAT) are tried by hand.
- The Android app has its own suites in `mobile/`, not run by `npm test` at the root. `npm run
  check` and `npm test` there are run by the `android` and `play` jobs of the Release workflow before they
  build the APK and the App Bundle; `npm run test:core` and `npm run smoke` by no workflow. `npm test` there: the mobile bridge with a fake native plugin in place of
  Capacitor's (`test/bridge.test.ts`), Capacitor's configuration (`test/config.test.ts`), both
  builds of the page, each without the other's stand-in (`test/build.test.ts`), and the
  release's versionCode and Play's (`test/version.test.ts`), and the upload to Google Play
  against a stand-in for Google's token address and the Play Developer API (`test/play.test.ts`). `npm run test:core`: the Kotlin core on the
  JVM (JUnit), against an SSH server in the test (Apache MINA sshd) whose exec handler checks the
  command and a stand-in daemon (a local HTTP server); its cases mirror `test/remote.test.ts`
  and `desktop/test/daemon.test.ts`. For a paired computer it runs the Pine app's real access host
  under Node (`mobile/test/support/access-host.ts`, one helper for both cores, tested by
  `mobile/test/access-host.test.ts` in `npm test` there) and drives the core above its `WebRtc`
  interface on libdatachannel's JVM binding (`LibDataChannelRtc`, a test dependency only, which
  needs sshj's window at 512 KiB: the binding's 0.24.1 against the Pine app's 0.24.6 loses bursts
  above about 1 MiB). If that binding ever breaks these tests, `dev.onvoid.webrtc:webrtc-java`
  can take its place behind the same interface. The helper's service is `http` on the loopback:
  the tests name `https://pine.test` and reach it through a route that only `Remote`'s internal
  constructor takes, and a test fails when the public one accepts `http`. One root test,
  `test/mobile-remote.test.ts`, fails when the command the core runs over SSH differs from
  `remoteCommand()`. `npm run smoke` is by hand:
  an emulator without a window, a test SSH server on this computer (`SmokeMachine.kt`) running
  the real `pine service` on a home of its own with the scripted model server. It is the one
  test of the WebView's hardening in `PinePlugin.kt` (permission denial, `onCreateWindow`, no
  second window, no file access, the navigation rules), each a named check that fails the run,
  and of the back button (closes the open sheet, then leaves) and the return from the
  background (still connected after back and after HOME). It is also the one test of Google's
  libwebrtc (`androidTest/.../LibWebRtcTest.kt`: pairs, connects, and sends 2, 4 and 6 MiB each
  way against the real access host behind a TLS front at `https://10.0.2.2:<port>`), and of
  pairing in the app: a pasted link, an App Link while running and at start (verified by hand with
  `pm set-app-links`, since Android verifies only against the service on the web), a malformed
  link and an `http` service refused. The TLS front's authority is trusted by the debug build
  alone (`src/debug/`, from `-PpineSmokeAuthority`); a release build has neither the config nor
  the file. Run it before a release that changes `mobile/` or upgrades Capacitor.
- The iOS app's suites are in `mobile/` too. `npm test` there covers the iOS bridge and the iOS
  page's policy. `swift test` in `mobile/ios-core/` (run by hand: no workflow runs it for now) drives the Swift core
  as the Kotlin tests drive theirs, against a real OpenSSH `sshd` the test starts on a loopback
  port with a forced command that checks the remote command, and a stand-in daemon; it replays
  the same JSON cases in `mobile/cases/` as `npm run test:core`, so a case added for one core is
  run by both. `npm run smoke:ios` is by hand: a simulator of its own booted with `simctl` (never
  the Simulator app), the app built signed to run locally (the Keychain needs it), and a hosted
  XCTest (`ios/App/AppTests/SmokeTests.swift`) that evaluates JavaScript in the real page against
  the same `SmokeMachine.kt` at `127.0.0.1`. It is the one test of the web view's hardening on
  iOS (the policy, the UI delegate's refusals, no file access, the media scheme and its ranges,
  no window, the navigation rules), each a named check that fails the run, of the return from
  the background, of the status bar, and of the Keychain key across a relaunch. Its `testPairing`
  pairs with the real access host (behind a TLS front whose authority `simctl keychain
  add-root-cert` adds to that simulator alone) by a pasted link and by `pine:` addresses, which it
  opens with `UIApplication.shared.open` from inside the app, since SpringBoard's "Open in Pine?"
  cannot be answered by a hosted test; a cold start by a `pine:` address is therefore not covered.
  `swift test` drives the Swift core against the same access host helper.
- What no test has tried for the mobile app's pairing: a real phone, an Android phone with 16 KB
  memory pages, cellular networks, and AltStore or Sideloadly installing the IPA that carries
  libdatachannel and OpenSSL. Try them by hand before a release that changes that path.
- The web client has its own suites in `web/` and `web/relay/`, not run by `npm test` at the
  root but by the `build` job of `.github/workflows/web-preview.yml` on a pull request that
  touches `web/`, the desktop page or what it is built from, or the workflow, before its preview is deployed. `npm test` in `web/`: the web bridge through the contract the page calls, in Node with a
  stand-in for SSH (`test/support/fake-ssh.ts`): the message door (another window, a method not
  on the list, bad arguments), host-key trust and change, `local: false`, media and link rules,
  reconnecting, the choice on an iPhone or iPad (`test/app-choice.test.ts`: the code unused before
  it, no choice on other devices); and the SSH core in headless Chrome for Testing against a real `sshd` on a
  loopback port with its own host key and `authorized_keys` (`test/support/machine.ts`): no test
  touches `~/.ssh` or the system's sshd. `npm test` in `web/relay/`: the relay's fetch handler
  with `connect()`, the name lookup and the WebSocket pair handed in (a stand-in TCP server on a
  loopback port; a pair that delivers Blobs unless asked otherwise, as workerd does), and the
  statement for App Links (`test/app-links.test.ts`). One root
  test, `test/web-remote.test.ts`, fails when the command the web bridge runs over SSH differs
  from `remoteCommand()`. `npm run smoke` in `web/` is by hand: the deployment under `wrangler
  dev` (local, never logged in to Cloudflare, its files in a temp folder), headless Chrome for
  Testing with a throwaway profile, a `sshd` of its own running the real `pine service` on a
  home of its own with the scripted model server; each named check fails the run. Run it before
  a release that changes `web/` or upgrades wrangler, Chrome or the SSH library.
- The Test workflow runs on Linux (x64, arm64), macOS and Windows for a push to `next`, and on
  Linux x64 alone for a pull request against `next`. A test that cannot run on a
  system skips itself with the reason (`skip: process.platform === "win32" && "..."`), never
  silently. Windows' helpers (`*.cs`) are built and run by tests gated on `win32`, which only CI
  runs; on Windows the tests' commands run in `auto` mode (`harness()`), since there is no sandbox.
  GitHub's runners are slower than a desk: `PINE_TEST_PATIENCE` multiplies every `until`.
- Cleanup is tested on folders of the test's own, with files whose time is set back (`aged` in
  `test/cleanup.test.ts`): no test waits for a file to grow old, and none removes anything outside its
  temp folders. pine tidies once at a start, beside a test's first lines: a test that counts what a pass
  removes awaits `agents.tidy()` before it puts its old files there (passes run one after another). The
  worktree tests make a repository in the account's home, as `test/worktrees.test.ts` does. The run in which pine
  asks an agent about its files has a prompt of pine's own, so a test scripts it by a file in that workspace whose
  name is the script's (`@@REF:review@@`): the name stands in the list the agent is shown. Whether a chore is due is
  asked of the scheduler directly (`choresDue`), with the time it last ran set back in the store.
- A new security property needs a test that fails without the code that provides it.
