/** Builds dist/{plugin.mjs,manifest.json}, the folder `p0 plugin add` takes. */
const built = await Bun.build({
  entrypoints: ["src/index.ts"],
  outdir: "dist",
  naming: "plugin.mjs",
  target: "node",
  // Self-contained: the packaged desktop app has no `effect` package for a plugin to import.
  // Minifying also drops the build machine's file paths from the bundle.
  minify: true,
});
if (!built.success) throw new AggregateError(built.logs, "Build failed");
const { default: plugin } = await import(`${process.cwd()}/dist/plugin.mjs`);
await Bun.write("dist/manifest.json", `${JSON.stringify(plugin.manifest, null, 2)}\n`);
export {};
