# Changing pine itself

pine's source code is public, and an agent can change it when you ask: add a feature to pine, or
fix a bug of pine's own.

> Can you change yourself? Show the time of the last message in the side bar.

The agent never changes the pine that runs it. It works in a copy of pine's code (a clone of pine's
repository), runs pine's tests there, and shows you the result. The pine that runs stays as it is,
until you tell the Pine app to run the clone's pine ("Running the clone's pine").

The rest of this page is for the agent.

## What the computer needs

Check first, with one shell command: `node --version && npm --version && git --version`.

| Program | What is needed |
|---|---|
| `node` | Node 24 or newer |
| `npm` | Any version. It comes with Node |
| `git` | Any version |

The Pine app brings a Node of its own, which your shell does not find, and neither npm nor git. So
all three have to be installed on the computer.

When one is missing, or Node is older than 24: do not install it yourself. Tell your owner which
one, and that Node from nodejs.org brings npm. If your shell still does not find it afterwards,
pine has to be restarted: your shell has the `PATH` pine was started with.

## The mode it needs

The work needs `auto` mode (or `bypass`). `npm test` starts sandboxes of its own, and macOS refuses
a sandbox inside pine's sandbox; and `git clone` and `npm install` need the network, which pine's
sandbox closes unless your owner opened it.

The note in front of your owner's message says your mode. In `safe` or `manual`, say that this work
needs `auto`, and stop. Your owner sets the mode ([security.md](security.md), "Modes: how
much an agent does without asking").

## A clone, not the pine that runs

The program that runs you is closed to you in every mode: you cannot change it, and no folder in it
can be opened for a conversation. A pine installed from npm or with the Pine app is also only the
built program, without its tests, its git history and its `AGENTS.md`. So the work happens in a
clone:

```bash
git clone https://github.com/pmndre/pine.git ~/pine-dev
```

The repository is public: no account and no key. The clone is on the branch `next`, where pine's
work goes.

Put the clone in a folder of your owner's that is outside pine's home (`~/.pine`), such as
`~/pine-dev`, or where your owner says. Do not clone into your workspace: it usually lies in pine's
home, and pine refuses to open a folder there.

Then ask your owner to open the clone as the conversation's folder, and end your turn: only your
owner opens a folder, and not while you work ([coding.md](coding.md), "A folder for a
conversation"). Name the folder in full. Typing `pine ~/pine-dev` in a terminal
does the same: it opens a conversation of the main agent there. With the clone as the folder:

- your shell and file tools start in it;
- the clone's `AGENTS.md` is in your instructions, whole. It is long (over 140 000 characters), so
  the model needs a large context window;
- the code pane shows your owner the files you changed, each with its diff.

A conversation's history is kept per folder: once the folder is opened, what was said before is no
longer in front of you. Ask your owner to say what to change after they opened it.

## The rules of a change

The clone's `AGENTS.md` is the rule book: commands, where things are, the rules that keep pine safe,
how tests are written, style. `docs/dev/` in the clone has what only a contributor needs
(`docs/dev/README.md` lists it). Follow both. The pine that runs you has no `AGENTS.md`; only the
clone has one.

## The commands

All in the clone. `desktop/` is the Pine app's folder in it.

| Command | Where | What it does |
|---|---|---|
| `npm install` | The top of the clone, then again in `desktop/` | Fetches what pine and the app's page are built on. Once after cloning, and again after a `package.json` got new entries. It may change `package-lock.json`: leave that file out of your commit unless you added a dependency |
| `npm run check` | The top, and in `desktop/` for a change to the app | The type check. It has to end without an error |
| `npm test` | The top | All tests, against a scripted model: no real model, no network. A few minutes: start it with `background: true`. Run it before you show anything. Up to four failures are run again, each alone; one that passes then is named ("Passed alone") and does not fail the run |
| `npm run desktop:test` | The top | The Pine app's tests, for a change under `desktop/` or to what the app uses of pine. A few minutes, without a window: start it with `background: true` |
| `node src/cli.ts <command>` | The top | The clone's code in place of the `pine` command. A command that starts `pine` or `pine.js`, or names `bin/pine.js`, is not run. Unless it is given `--home <folder>`, it works on your owner's own pine home: run just `manual` that way (`node src/cli.ts manual <words>` searches the clone's manual) |
| `npm run dev:preview` | `desktop/` | The app's page as the clone has it, in a browser, on a throwaway pine with a scripted model. Nothing of your owner's pine is touched. It keeps running: start it with `background: true` |

Which other test suites there are (the app's, the phone app's), and when to run each, is in the
clone's `AGENTS.md`.

## Looking at the change

For a change to the app's page, or to see pine run with your change:

1. Start the preview with the `bash` tool, `background: true` and
   `cd desktop && npm run dev:preview` ([coding.md](coding.md), "Commands in the background").
2. Read its output file for the line `preview  http://localhost:<port>/`: that is the address. The
   port is the clone's own, the same at every start. Two more lines follow, `pine     ... on a
   throwaway home in ...` and `seeded   ...`. If the output says the port is in use, start it again
   as it tells you (`PORT=<free port> npm run dev:preview`).
3. Open that address with `browser_navigate`, written as it was printed. pine asks your owner once
   (not in `bypass`), because the address is on this computer ([mcp.md](mcp.md), "Local
   addresses"). The question waits five minutes. When the answer is `not approved (timeout)`, do
   not try again: end your turn, say that the preview waits for a yes, and open the address
   again when you are told somebody is there. In the Pine app on this computer your owner sees the
   page in the browser beside the conversation ([desktop.md](desktop.md), "The browser").
4. The page opens narrow there: its side bar is hidden, and a sample question may lie over it. Put
   the question away with its `Later` button and open the side bar with the button for it. Your
   owner sees the page whole by laying the browser over the whole window (`⌥⇧⌘B`, or the button at
   the end of its address line; [desktop.md](desktop.md), "The browser"): say so when you show it.
5. The preview's model is a script that echoes what it is told. Look at the page, not at answers.
6. A change under `desktop/src` shows in the open page by itself. The preview's pine was started
   with the code as it was then: after a change under `src/`, stop the preview and start it again.
7. A screenshot is saved in the browser's own folder. To show it in your answer, copy it into your
   workspace with the shell.
8. When you are done, end it with `stop_program`: the preview stops and removes its throwaway home.

Look at the preview before you run `npm run desktop:test`, or see "Problems": those tests leave
the preview's page blank.

## Show your owner first

When `npm run check` and `npm test` pass, commit in the clone, and say what you changed, in which
files, which commit, and what the tests said. Then wait for your owner. After a further commit, run
the checks again and read the manual pages you touched against what the code does now.

- Nothing is sent anywhere by itself: pine does not push, publish or open a pull request. The
  change is only in the clone on this computer.
- Do not push and do not open a pull request unless your owner asks for it in words. In `auto` mode
  pine does not ask before a `git push`.
- The change is not in the pine that runs you.

## Running the clone's pine

You cannot do this, and there is no tool for it. It is done by hand in the Pine app: a click on the
foot of the side bar, then `Use the pine of a folder…`, then the clone
([desktop.md](desktop.md), "The pine of a folder in place of the app's own"). Say where the clone
lies, in full, and which commit.

| What to say about it | |
|---|---|
| Before | `npm install` has to have been run in the clone (the app runs none), and the clone has to lie outside pine's home. The app has the running pine copy its database and configuration into `data/copies` in pine's home. Commit first: what runs is what the clone holds |
| The switch | pine is stopped and started again on the clone's code, on the same home. A conversation at work is cut off, this one too: end your turn before the switch |
| What changes | The daemon. The app's window stays the app's own, so a change under `desktop/src` does not show there |
| The way back | The same menu, `Back to the app's pine`. A pine that does not start goes back by itself |
| Afterwards | The clone is the pine that runs you: you can no longer change it, in any mode, and a conversation that had it as its folder works in your workspace. For more work, the app has to go back first |

## Problems

| What you see | Why | What to do |
|---|---|---|
| `Not run: the pine program is your owner's way to run and change pine` | The command starts `pine` or names `bin/pine.js` | In the clone, `node src/cli.ts <command>` |
| `sandbox_apply: Operation not permitted` in the tests' output | The tests ran inside pine's sandbox | The work needs `auto` mode. Tell your owner |
| `that is pine's own folder, or contains it` when your owner opens the folder | The clone lies in pine's home, for instance in your workspace | Clone again outside pine's home |
| `node`, `npm` or `git` is not found | It is not installed, or pine was started before it was | Tell your owner ("What the computer needs") |
| `The preview could not start: port … is in use` | Another preview or program has the port | `PORT=<free port> npm run dev:preview` |
| The preview's page is blank, and its console says `_jsxDEV is not a function` | `npm run desktop:test` built the page meanwhile, and the preview's cache is stale | Stop the preview, remove `desktop/node_modules/.vite`, start it again |
| `is part of pine's own code, which agents cannot change` in the clone | The clone was made the pine that runs | It has to be exchanged for the app's pine again first ("Running the clone's pine") |
