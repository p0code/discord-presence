# p0code Discord presence

An installable p0code plugin that shows your agents on your Discord profile:

    Playing <your Discord application's name>
    1 agent working
    Using Claude Sonnet 5.5 · my-project

Status counts agents from the viewer's side: `2 agents working`, `1 agent working · 1 needs
input`, or `Idle`. The timer counts from when the plugin started.

## Set up

The desktop app needs a build that can install external plugins (newer than
0.2.7-nightly.20261204.8).

It works out of the box with a shared "p0code" Discord application. Install it from the Shop tab on
Settings → Plugins (or build it yourself: `bun build.ts && p0 plugin add ./dist`) and turn it on.

To show a different name after "Playing", create your own application at
https://discord.com/developers/applications, copy its **Application ID**, and put it in `config.json`
(the status line in Settings → Plugins shows where it is). No restart needed. Leave `clientId` empty
to use the default.

```json
{ "clientId": "123456789012345678", "showProject": true, "largeImage": "" }
```

`largeImage` is an https image URL, or the key of an art asset. Empty uses the default `p0code` asset. A small provider icon (`claude`, `openai`, `antigravity`, `opencode`) is picked from the model name; those assets must exist in the Discord application.

## Privacy

Anyone who can see your Discord activity can see the model, status and project name. Set
`showProject` to `false` to hide the name. Thread titles and messages are never sent.

The Discord desktop app must be running on the same machine as the p0code server.

## Building

Needs `effect` and `@t3tools/plugin-api` from a p0code checkout in `node_modules`.
