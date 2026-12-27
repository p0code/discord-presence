# p0code Discord presence

Show agent activity on your Discord profile. A typical card reads

    Playing p0code
    2 agents working · 3 subagents working · 1 needs input
    Using Claude Sonnet 5.5

The first count includes starting and running agents. The subagent count comes from the
same running-work data as p0code's sidebar. A finished task awaiting delivery doesn't count.
Zero counts are omitted. When activity stops, the card shows `Idle` and the last model.
The timer starts when you enable the plugin.

## Set up

Run Discord desktop on the same machine as the p0code server. Install **Discord presence**
from **Settings → Plugins → Shop** or build and install the local bundle below.
Review its permissions, activate it and turn it on. The shared p0code application needs
no additional setup.

## Privacy and upgrades

**Project names are hidden by default.** Anyone who can see your Discord activity can
see your model, counts, input status and elapsed time. Thread titles, links and messages
are never included. To hide the whole card, turn the plugin off.

To share the active project name, open **Settings → Plugins → Installed → Discord presence →
Configure** on web or desktop and turn on **Show project name on Discord**. The choice applies
to this server, including when you configure it remotely. The plugin checks for changes every
five seconds. Switching sharing off closes the current Discord connection immediately.
Even with sharing enabled, the idle card omits the project.

Version 0.1.x wrote `showProject: true` automatically. Version 0.2.0 ignores that legacy
value until you opt in again. Older hosts without the activity summary show agent counts
only. The switch needs a server and client that support plugin-defined settings.

## Optional configuration

The plugin stores `config.json` in its data directory (`plugins/discord-presence` under
the server's state directory). The switch saves your choice here. A version 2 file can look like

```json
{ "version": 2, "clientId": "", "showProject": false, "largeImage": "" }
```

Only a boolean `true` in a version 2 file enables sharing. Invalid JSON stops presence until
the file is fixed. Configuration changes take effect without a restart.

To change the name after “Playing”, create an application in the
[Discord developer portal](https://discord.com/developers/applications) and use its
Application ID for `clientId`. Empty uses the shared application. `largeImage` accepts an
HTTPS image URL or an art asset key and defaults to `p0code`. The optional provider icons
use the `claude`, `openai`, `antigravity` and `opencode` assets in that application.

## Building and testing

Use Bun and a p0code checkout with the updated plugin API and workspace dependencies installed.
From this repository, set `P0CODE` to the absolute path of that checkout, then run

```sh
bun install --frozen-lockfile --ignore-scripts
mkdir -p node_modules/@t3tools
ln -s "$P0CODE/packages/plugin-api" node_modules/@t3tools/plugin-api
ln -s "$P0CODE/packages/contracts" node_modules/@t3tools/contracts
bun run test
```

The test builds the bundle, then uses an isolated fake Discord socket on macOS or Linux.
Install the built folder with `p0 plugin add ./dist`. Package just `manifest.json` and
`plugin.mjs` from that folder for distribution.
