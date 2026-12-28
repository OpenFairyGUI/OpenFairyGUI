# OpenFairyGUI architecture

UAM is the public declarative authoring contract. Document / Property Graph is Core's internal materialization and protocol model. Imported files and read diagnostics determine source completeness; query, preview, save and publish are separate capabilities.

| Package | Ownership |
|---|---|
| Core | Formal properties, UAM, selectors, transaction semantics, craft linting, canonical `ProjectManifestV1`, `strings.xml` / sidecar / XML / binary codecs and platform I/O |
| Functions | Stateless transaction results, validation, atlases, publishing, single-component in-memory preview compilation, manifest generation and limited recovery |
| Backend | Sessions, locks, revision, storage coordination and read/authoring/runtime services; browser-safe root |
| CLI | Arguments, exit codes and JSON envelopes; calls Functions/Backend |
| MCP | Backend transport mapping, budgets, documentation and prompts; optional host-injected publishing |
| preview-kit | Zero-DOM, dependency-free preview geometry, hit-testing, canvas manipulation math, and Gear/Transition evaluation utilities |
| test-utils | Test helpers and pinned public fixtures |

Node capabilities use /node entries. All packages distribute pure ESM (supporting Node 22+ native ESM and single-graph require(esm) runtime identity). Installed packages contain built entries, declarations and offline docs; CLI does not inline private dependency copies.

## Data flow

```mermaid
flowchart TD
    XML[Project files] --> Reader[Core Reader] --> Document[Document / Property Graph]
    Binary[Trusted binaries] --> Reader
    Document <-->|lift / materialize| UAM[UAM]
    Client[CLI / MCP / SDK] --> Session[Backend session and revision]
    Session --> Functions[Functions authoring] --> Transaction[Core transaction]
    Transaction --> UAM
    Session -->|save| Writer[Core Writer] --> XML
    UAM --> Host[Node / Web publish host] --> Publish[Functions publish] --> Artifacts[Artifacts]
    Client -->|explicit host publish| Host
```

Transactions execute on private copies and commit only on success. Preflight executes and discards without reserving a revision. Backend serializes session operations; apply and save each check revision. Full model reads omit primary resource bytes, which have a separate revision-bound read API.

Reading, UAM validation and host decoding are separate layers. Invalid means definite errors; incomplete means missing data or capabilities. Save stages project-owned files, rechecks identity and rolls back failures, preserving unrelated files; cleanup failures report retained backups. Path authorization, real file identity and locking belong to Backend/host, not MCP annotations.

Functions owns Node/Web publishing and also exposes the browser-safe, zero-Sharp `compileComponentPreview()` compiler for transitive single-component closure in-memory `.fui` bundles with 1:1 raw asset buffers and stable display-node maps. The browser-safe `@openfairygui/backend` root exposes `createBackendHostController(runtime)` and `BackendRuntimeOptions.onMethodCall` for host method observation, dirty-diff summaries, component-scoped revert and save (`revertComponent` / `revertBackendSessionComponent`, `saveComponents` / `saveBackendSessionComponents`), async SHA-256 digests, batch byte reads, and live session preview compilation (`compileComponentPreview`); `@openfairygui/backend/node` builds on this with `createNodeBackendHostController(runtime)` (adding disk path resolution) and explicit publish bridges `materializeSessionDocument` and `publishBackendSession` to capture revision-pinned session snapshots atomically and publish through an in-memory source-byte overlay (including unsaved edits and assets when `allowDirty: true`, skipping project plugins and code generation by default) without adding methods to `BackendRuntime` or breaking root browser safety. `@openfairygui/functions/node` provides `generateProjectManifestNode()` (wrapped by `ofgui manifest`) for deterministic `ProjectManifestV1` indexes under the repo-wide no-symlink and case-collision policies. Default MCP does not publish. An injected publish callback owns authorization, output confinement and plugin policy without adding Backend methods. CLI tx opens a fresh session per invocation and previews, applies, validates, saves and closes under one lock; a separate preflight process does not preserve session revision.

Transaction preflight checks operation envelopes and selector literals in `preflight/operation-shape.ts`, constrained by canonical transaction types. `payload-schema.ts` checks snapshot fields against generated `uam/generated/operation-payload-schema.ts`: types, required and undeclared fields, finite numbers, tuples, bytes and cycles. It reports exact field paths with domain-owned diagnostic codes without MCP transport limits. Structural errors stop subsequent domain semantics checks. Diagnostic text uses `describeValue` to avoid converting caller objects; unexpected execution errors become `execution_failure`.

The contract generator emits the Core payload table from the same canonical snapshot as MCP; `scripts/contracts/payload-schema.mjs` owns this transport-independent projection. Core does not depend on Zod.

## Contracts and documentation

Core/Backend/CLI TypeScript types generate operation schemas and command envelopes. Backend/docs distributes the installed corpus. MCP compiles full validators lazily and checks input budgets before deep validation; tools/list emits compact output envelopes (preserving per-tool error codes and host policy branches) while server-side execution still validates the complete generated output schemas. Native binary inputs and outputs both use base64, and complete payloads remain in structuredContent; `content[].text` defaults to a bounded JSON mirror (omitting oversized binary/string leaves, configurable via `textContentMode` to `summary` or `placeholder`); arbitrary JSON metadata is not converted to bytes. `stripClientMetadataKeys` / `beforeValidate` run prior to input validation, `toolPolicies.requiredFields` monotonically tightens optional inputs, and `beforeCall` runs after input validation and before Backend invocation.

See [contracts](./guide/contracts.md), [validation](./project-validation.md), [diagnostics](./guide/diagnostics.md), [installed docs](./guide/installed-docs.md), [publish settings](./editor-publish-settings.md), [binary format](./fairygui-binary-package-format.md) and [plugins](./publish-plugins.md). Implementation entrypoints belong in [task recipes](./guide/task-recipes.md); verification in [development](./guide/development.md).
