# p0code Discord presence

An installable p0code plugin that shows your agents on your Discord profile:

    Playing <your Discord application's name>
    claude-sonnet-5-5
    Working · my-project

Status is `Working`, `Waiting for you` or `Idle`, with the number of agents when more than one is
busy. The timer counts from when the plugin started.

## Set up

The desktop app needs a build that can install external plugins (newer than
0.2.7-nightly.20261204.8).

1. At https://discord.com/developers/applications, create an application. Name it `p0code` (this is
   the name after "Playing") and copy its **Application ID**.
2. Install it from the Shop tab on Settings → Plugins, or build it yourself:
   `bun build.ts && p0 plugin add ./dist`
3. Turn it on in Settings → Plugins. Its status line shows where `config.json` is.
4. Put the ID there. No restart needed.

```json
{ "clientId": "123456789012345678", "showProject": true, "largeImage": "" }
```

`largeImage` is an https image URL, or the key of an art asset uploaded to your application.

## Privacy

Anyone who can see your Discord activity can see the model, status and project name. Set
`showProject` to `false` to hide the name. Thread titles and messages are never sent.

The Discord desktop app must be running on the same machine as the p0code server.

## Building

Needs `effect` and `@t3tools/plugin-api` from a p0code checkout in `node_modules`.
