# Cleanup and storage

pine removes by itself what nobody needs any more, after a time you set. What an agent keeps in
its workspace is different: only the agent knows what it relies on, so no rule removes that. The
main agent tidies a workspace when you ask, together with the agent, and you confirm what goes.

## What goes by itself

pine tidies when it starts and every six hours. `pine storage tidy` does it now.

| What | When it goes | Set by |
|---|---|---|
| A conversation nobody wrote in | After some days. Never: an agent's `main`, one that is pinned, in a group, open in a tab, subscribed to a source or scheduled ([agents.md](agents.md#sessions)) | `cleanup.conversationDays` |
| What a sub-agent, or an agent handed a task, did step by step | Some days after it ended, or with the conversation that started it. Its answer stays in the conversation | `cleanup.runDays` |
| Files in an agent's temp folder (`$TMPDIR`) | Some days after they were last written. The output of a command that still runs in the background stays | `cleanup.scratchDays` |
| Caches in an agent's private home (npm, pip, a browser an agent installed) | When they hold more than a number of megabytes: the ones written longest ago go first | `cleanup.cacheMb` |
| Files in workspace folders you named for an agent | Some days after they were last written | `cleanup.folders` |
| What was tidied out of a workspace (its `.trash`) | Some days after it was put there | `cleanup.trashDays` |
| Events, pictures tools returned, copies of reset conversations | When they are older than the event log reaches back | `cleanup.eventDays` |
| pine's log (`data/pine.log`) | Its older half, when the file holds more than a number of megabytes | `cleanup.logMb` |
| Files an event source received (mail attachments, Telegram pictures, FTP uploads) | After the source's own `keepDays` (7) | The source ([source-types.md](source-types.md)) |
| A worktree no conversation works in | When its work is merged. One with work that is not merged is folded after some days, if you set that | `cleanup.worktreeDays` |
| Folder states kept for `/undo` | When no message refers to them any more | Nothing to set |

An agent that is working is left alone: its temp files and caches are looked at the next time.

## Settings

Each is a number of days or megabytes. `0` means never (for the trash: deleted at once).

| Setting | Default | What it says |
|---|---|---|
| `cleanup.conversationDays` | `7` | Days without a message after which a conversation is removed. |
| `cleanup.runDays` | `14` | Days the record of what a sub-agent did is kept after it ended. |
| `cleanup.scratchDays` | `7` | Days a temp file is kept after it was last written. |
| `cleanup.cacheMb` | `1024` | Most megabytes an agent's caches may hold. |
| `cleanup.trashDays` | `7` | Days a tidied file waits in the workspace's trash. `0`: deleted at once. |
| `cleanup.folders` | none | For one agent only: folders of its workspace and after how many days a file there is deleted, e.g. `{ "audio": 2 }`. |
| `cleanup.worktreeDays` | `0` | For all agents only: days after which a worktree nobody works in is folded. `0`: it stays until you fold or discard it. |
| `cleanup.eventDays` | `30` | For all agents only: days the event log reaches back. |
| `cleanup.logMb` | `10` | For all agents only: most megabytes of the log file. |

The first five hold for every agent, and an agent can have its own number.

| Where | For all agents | For one agent |
|---|---|---|
| A file | `"cleanup"` in `pine.json` | `"cleanup"` in `agents/<id>/agent.json` |
| The Pine app | Settings > General > Cleanup | Settings > Agents > the agent > Cleanup |
| The main agent | `set_setting` (`cleanup.cacheMb`) | `update_agent` with `cleanup` |
| A terminal | Edit the file | `pine agent update <id> --cleanup '{"conversationDays": 3}'` |

```json
{ "cleanup": { "conversationDays": 3, "trashDays": 2, "folders": { "audio": 2, "exports": 14 } } }
```

That is an agent whose conversations go after three days, and whose sound files and exports are
deleted by age. Use `cleanup.folders` for what an agent makes again and again and nobody needs for
long: a voice agent's sound files, a reporting agent's exports. Every file in such a folder is
deleted for good once it is that old, whatever it is. A folder that holds the agent's skills
cannot be named, nor the whole workspace.

`limits.conversationDays` and `limits.eventRetentionDays` are the old names of
`cleanup.conversationDays` and `cleanup.eventDays`. They are still read.

## Storage: what takes how much

| Where | What you get |
|---|---|
| `pine storage` | What pine's home holds: for each agent its conversations, sub-agent records, workspace, trash, temp files and caches, with what goes by itself for it; pine's database and log; worktrees nobody works in |
| `pine storage tidy` | Removes now what the settings say goes |
| `pine storage clear <agent> caches\|temp\|trash` | Empties one of an agent's places that hold nothing it relies on |
| `pine storage fold <folder>`, `pine storage discard <folder>` | A worktree nobody works in: keep its work on its branch and remove the folder, or drop both |
| Settings > Storage in the Pine app | The same, with a Clear button per place and Tidy now |
| `storage` (the main agent's tool) | The same list, for the agent to read when you ask about disk space |

## Tidying a workspace

Ask the main agent: "tidy up the voice agent's workspace". It does three things.

1. It looks at what lies there, by name (`workspace_files`). pine adds what it knows about each
   file: its size and age, whether the agent's memory, instructions or a schedule name it, and in
   how many kept conversations the agent used it and when last.
2. It asks the agent what it still needs (`delegate`), with that list. An agent's answer alone is
   not trusted: a small model names files that are not there and forgets ones that are. The main
   agent compares the answer with the list.
3. It proposes what goes (`clean_workspace`). You see every name with its size and say yes or no.

The files go into `.trash` in that workspace, where they lay, and are deleted after
`cleanup.trashDays`. Until then you or the agent can move one back. With `trashDays` `0` they are
deleted at once, and the question says so.

| Tool | What it does |
|---|---|
| `workspace_files` [`agent`] [`folder`] | Lists a workspace by name with what pine knows of each entry. It reads no file. Its result counts as outside content, since a name can come from a web page or a mail |
| `clean_workspace` [`agent`] `remove` [`why`] | Takes the named files and folders out of a workspace, after your yes. A name that is not there is refused, and nothing is removed |
| `storage` | What pine's home holds and what goes by itself |

What always stays, whatever is asked: the agent's own files (`AGENTS.md`, `SOUL.md`, `TOOLS.md`,
`MEMORY.md`) and its skill folders. An agent that is working is not tidied. Only the main agent
has these tools.

To have it done regularly, give the main agent a schedule: "every Sunday, tidy the workspaces of
all agents". You still confirm what goes, each time. Run it in a conversation of its own: looking
at file names marks the conversation as having read outside content
([security.md](security.md)).

## Worktrees nobody works in

When you remove a conversation that worked in a worktree, the worktree goes with it if its work is
merged. If not, it stays in your repository, and pine tells you once. From then on:

- When its work is merged and nothing is open in it, pine removes it at the next tidying.
- With `cleanup.worktreeDays` set, pine folds it after that many days: what is open is committed on
  its branch (`pine/<name>`), the folder is removed, the branch stays. Its work is never dropped.
- You fold or discard one yourself in Settings > Storage, or with `pine storage fold` and
  `pine storage discard`.

A worktree under `.pine/worktrees` that this pine did not leave itself (another pine's that works
in the same repository, or one from an older version) is listed, and no rule removes it: only you
fold or discard it.

A sub-agent's worktree that a stopped pine left behind is finished at the next start: its work is
committed on its branch and the folder removed. A sub-agent's branch (`pine/<name>-sub`) is deleted
once your repository has merged it.

## What pine does not remove

- Anything in a workspace outside the folders you named, until you confirm a tidying.
- Anything in a folder you opened for a conversation.
- A worktree that holds work, unless you set `cleanup.worktreeDays` or fold it yourself.
- The system's temp folder (`/tmp`), which an agent may write when `sandbox.sharedTmp` is on.

## Problems

| What you see | What to do |
|---|---|
| A conversation is gone | It was unused for `cleanup.conversationDays`. Pin or group what you keep, or give the agent a larger number |
| An agent downloads the same packages again and again | Its caches go over `cleanup.cacheMb`. Raise it for that agent |
| A file an agent needs was tidied away | Move it back out of `.trash/<number>/` in its workspace. Tell the main agent which files to leave alone next time, or have the agent note them in its `MEMORY.md` |
| `clean_workspace` refuses a name | It is not in the workspace as written. The main agent has to name files exactly as `workspace_files` lists them |
| A sub-agent's steps cannot be opened any more | Its record is older than `cleanup.runDays`. Its answer is still in the conversation |
