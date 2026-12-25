# Publish Plugins

This document defines the publish plugin contract currently supported by the OpenFairyGUI Node.js publishing pipeline. These plugins apply only to OpenFairyGUI automation and are not FairyGUI Editor plugins.

## Host boundary

Only the Node.js adapter, `publishNode()` from `@openfairygui/functions/node`, automatically discovers and loads publish plugins from a project's `plugins/` directory.

- The low-level `publish()` kernel does not access the Node.js filesystem. It runs only the hooks supplied through `PublishOptions.plugins`, and validates each plugin entry's hooks and `codegenEmitters` upfront.
- `publishBrowser()` does not inject plugins, so browser-safe publishing never loads Node.js plugins.
- `publishBackendSession()` disables project plugins by default (`allowProjectPlugins: false`), and pure in-memory sessions explicitly reject `allowProjectPlugins: true`.
- The `ofgui codegen` CLI command does not auto-discover or execute project `plugins/`.
- `genCode` remains a general post-publish capability. The Node.js adapter enables it by default, while the browser adapter disables it by default.

CLI `ofgui publish project.fairy --no-plugins` disables project plugin discovery and execution; the Node SDK supports `publishNode({ allowProjectPlugins: false })` or `publishNode({ plugins: [] })`. Plugins execute JavaScript/TypeScript with the current process privileges, including side effects during module loading; enable them only for trusted projects. `publishNode()` validates the raster `encoder`, target profile and publish options, explicit `--packages` names, and explicit `output` target before loading any project plugin module, so invalid requests trigger no module-load side effects. Hosts can also call the read-only `discoverPublishPlugins(pluginsDir)` helper exported from `@openfairygui/functions/node` to audit project plugins without executing plugin code.

With `-o`, the Node adapter stages and commits that output directory. Without `-o`, configured output locations are written without a cross-directory atomicity guarantee. Code generation and plugin writes outside the output directory are also outside rollback coverage. When an explicit `codeGeneration.codePath` override is supplied, writes through `options.fs` during code generation (including `genCode` plugins) are strictly contained under that root and reject symlinks; default code-generation paths also reject symlink targets.

`PublishNodeResult.plugins` (also surfaced in `ofgui publish --json` and `publishBackendSession()`) includes a read-only summary (`name`, `directory`, `status`, `failureMode`, `hooks`, `emitterIds`, and `reason`) whenever OpenFairyGUI plugins are loaded or skipped with warnings.

## Plugin directory

By default, `publishNode()` discovers publish plugins from the `plugins/` directory at the project root and loads them in deterministic directory-name order:

```text
MyProject/
  MyProject.fairy
  assets/
  plugins/
    my-openfairygui-plugin/
      package.json
      index.mjs
```

After reading a project, `publishNode()` first looks for this directory relative to the project root stored by the document. If the document has no project root but `assetsPath` identifies one, that location is used. If neither location is available, no plugins are loaded and publishing continues.

The following entries are ignored silently:

- hidden directories starting with `.` and `node_modules`;
- support directories without `package.json` (for example FairyGUI Editor `LuaAPI/` or `TsAPI/` directories);
- non-directory entries and top-level directory symlinks.

## Manifest

Each OpenFairyGUI publish plugin must live in its own subdirectory, provide a `package.json` manifest, and explicitly declare the `"openfairygui"` opt-in marker:

```json
{
  "name": "my-openfairygui-plugin",
  "main": "index.mjs",
  "openfairygui": true,
  "required": true
}
```

An object form is also supported (nested fields take precedence over top-level fields):

```json
{
  "name": "my-openfairygui-plugin",
  "main": "index.ts",
  "openfairygui": {
    "publishPlugin": true,
    "required": false,
    "failureMode": "warn"
  }
}
```

Current rules:

| Field | Rule |
|---|---|
| `openfairygui` | **Required opt-in marker**; `true` or `{ publishPlugin?: boolean, required?: boolean, failureMode?: "abort" \| "warn" }` (with `publishPlugin !== false`) identifies an OpenFairyGUI publish plugin. Missing, `false`, or `{ publishPlugin: false }` skips the directory silently without loading `main`. Any other value aborts publishing. |
| `name` | Required non-empty string; used for logging, plugin identity, and `PublishNodeResult.plugins`. Duplicate names emit a warning. |
| `main` | Required non-empty string; must resolve to a regular file strictly inside the plugin's own directory (rejects `..`, `.`, directories, and symlinks escaping the plugin directory). `package.json` itself must not be a symlink escaping the plugin directory. |
| `required` | Optional boolean (non-boolean values abort); when `true`, overrides `failureMode` and aborts publishing on validation, load, or execution failure. |
| `failureMode` | Optional, `abort` (default) or `warn` (invalid values abort); use `warn` only for an optional plugin that may fail without invalidating the publish. |

Directories without the `"openfairygui"` marker—including official FairyGUI Editor plugins declaring `"main": "main.lua"` or `"main": "main.js"`—are skipped silently without loading or executing their entrypoints. A directory with malformed JSON in `package.json` logs a warning and is reported as `skipped` in `PublishNodeResult.plugins`. The Node loader supports `.mjs`, `.cjs`, `.js`, and `.ts` plugins with runtime module caching disabled (`moduleCache: false`), so long-lived hosts always observe plugin edits without cross-run module-state leaks.

## Plugin API

A plugin may use a default object export:

```js
export default {
  async genCode(doc, settings, options) {
    // custom code generation
  },
};
```

It may also use named exports:

```js
export async function genCode(doc, settings, options) {
  // custom code generation
}
```

A plugin must export a plain/namespace object (primitive, `null`, and array exports are rejected), and mixing `export default` with conflicting named plugin exports is rejected.

Supported hooks and extension points:

| Export | Signature / Shape | Description |
|---|---|---|
| `onPublishStart` | `(doc, options)` | Runs before publish planning starts; `options` is a shallow-frozen read-only snapshot. |
| `genCode` | `(doc, settings, options)` | Runs during code generation for full takeover (invoked only when at least one selected package has codegen enabled). |
| `codegenEmitters` | `readonly CodegenEmitter[]` | Lightweight code-generation emitters evaluated before built-in emitters when no `genCode` hook takes over, reusing built-in package planning, identifier normalization, safe filename validation, and multi-extension cleanup. |
| `onPublishEnd` | `(doc, options)` | Runs before the main publish pipeline finishes successfully (not called on failure); `options` is a shallow-frozen read-only snapshot. |

Each `codegenEmitters` entry declares `id`, `matches(projectType, codeType)`, a non-empty list of safe dot-prefixed `cleanupExtensions` (for example `['.lua']` or `['.h', '.cpp']`; rejects `..`, whitespace, and path separators), and a synchronous or `async` `renderPackage(classes, plan, context)` returning `MaybePromise<Iterable<CodegenOutputFile>>`, plus optional `generatedMark`, `extraReservedKeywords` (a `Set` of non-empty strings), and `namespaceSeparator`. Invalid emitter definitions abort or skip the entire plugin's emitter set according to `failureMode`, and rendering, string-content checks, safe filename validation, and case-insensitive duplicate filename checks complete before stale-file cleanup or writes.

`genCode` arguments:

| Argument | Description |
|---|---|
| `doc` | The current `Document`. |
| `settings` | Resolved code-generation settings with defaults applied. |
| `options` | Code-generation context supplied for this publish, including `fs`, `packages` (filtered to packages eligible for codegen), `basePath`, `plugins`, `projectType`, `overrides`, `componentExtensions`, and `emitters`. |

All re-wrapped plugin validation, load, hook, and emitter errors preserve the original failure on `error.cause`.

## Lifecycle and fallback behavior

Current execution order:

```text
Node preflight (encoder / target / packages / output)
  -> discover & load plugins (sorted by directory name)
  -> validate plugins
  -> onPublishStart
  -> publish preflight & package planning
  -> atlas / binary publish
  -> genCode / codegenEmitters
  -> onPublishEnd
```

`onPublishStart` receives the host's writable filesystem and a read-only `options` snapshot before OpenFairyGUI computes its package publish plan so changes it makes to the `Document` and its publish settings participate in the current publish (`ofgui publish` forwards only explicitly supplied CLI flags instead of shadowing plugin setting updates). The standard Node adapter maps an explicit `output` to a sibling staging directory, but plugin side effects written through `basePath`, code-generation paths, or any other location outside that output are not rolled back automatically. A plugin that requires zero side effects on failure must write only below `options.output` or provide its own temporary-directory and commit step.

Code-generation behavior:

| Scenario | Behavior |
|---|---|
| Global `allowGenCode` is disabled, or no selected package requests codegen (without `forcePackageGenCode`) | Skip `genCode`, `codegenEmitters`, and built-in emitters. |
| No plugin provides `genCode` or a matching `codegenEmitters` entry | Use the built-in OpenFairyGUI code-generation emitters. |
| At least one `genCode` plugin succeeds | Treat code generation as plugin-owned and skip `codegenEmitters` and built-in emitters. |
| No `genCode` takeover and a plugin `codegenEmitters` entry matches | Render and clean matching extensions using the first matching emitter in directory-name order, skipping built-in emitters. |
| A `genCode` or `codegenEmitters` plugin fails | Abort publishing by default; with `failureMode: "warn"`, record a warning without mixing failed plugin writes into the returned codegen manifest (and for `codegenEmitters`, leave existing files untouched before cleanup/writes), then continue to subsequent or built-in emitters. |
| Every `failureMode: "warn"` `genCode` plugin fails | Fall back to matching `codegenEmitters` or built-in emitters. |
| A publish hook fails | Abort publishing by default; with `failureMode: "warn"`, record a warning and continue. |

## Relationship to FairyGUI Editor plugins

OpenFairyGUI publish plugins and FairyGUI Editor plugins use different protocols and are not directly interchangeable.

Both plugin types may coexist in the same `plugins/` directory without interfering with each other:

- OpenFairyGUI loads only plugins that explicitly declare `"openfairygui"` in `package.json`.
- FairyGUI Editor plugins (whether `"main": "main.lua"` or `"main": "main.js"`) and support folders such as `LuaAPI/` and `TsAPI/` lack this marker and are skipped silently without loading or executing their code.
- FairyGUI Editor loads plugins according to its own plugin rules.

When one feature must support both FairyGUI Editor and OpenFairyGUI automation, provide separate plugin entrypoints or adapters. They may share internal business logic, but each plugin entrypoint, lifecycle, and API contract must be implemented independently.

## Current limitations

- Plugin loading requires Node.js.
- Plugins are not part of browser-safe authoring sessions.
- The plugin API follows the current implementation and does not promise compatibility with the FairyGUI Editor plugin API.
