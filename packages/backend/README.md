# @openfairygui/backend

Stateful backend runtime and session services for OpenFairyGUI.

## Purpose

`@openfairygui/backend` is the first stateful runtime layer in the monorepo.

It owns:

- project/session lifecycle
- revisioned request handling
- coordinated save semantics, with atomic staged directory swaps on the Node adapter
- browser-safe project sessions
- browser-safe async project storage adapter
- adapter-backed file sessions and backend-local session locking
- capability discovery
- transport-neutral bootstrap

It also provides:

- service stratification (`read` / `authoring` / `artifact` / `runtime`)
- unified response metadata and diagnostics
- capability planes
- centralized path/workspace safety policy
- backend contract versioning surface
- compatibility policy
- revision-bound project identity outlines for transaction planning
- revision-bound single/batch entity queries, in-component display-node filtering, cross-component display-node search, and project-wide inbound resource-reference queries with explicit candidate limits and byte budgets
- bounded, detached public UAM model and primary resource-byte reads with edit-revision checks
- revision-bound read-only project validation reports and optional host-registered custom component extensions
- standalone browser-safe installed documentation and generated contract queries via `@openfairygui/backend/docs`
- in-process host session controls (`listBackendSessions`, `onSessionEvent`, `revertBackendSession`, `revertBackendSessionComponent`, `saveBackendSessionComponents`, and bounded in-session checkpoints via `createBackendSessionCheckpoint` / `listBackendSessionCheckpoints` / `restoreBackendSessionCheckpoint` / `discardBackendSessionCheckpoint`) kept as standalone helpers and exposed on `createBackendHostController` so `keyof BackendRuntime` stays 1:1 with formal Backend/MCP methods
- explicit Node bridge boundaries via `@openfairygui/backend/node` (`materializeSessionDocument`, `publishBackendSession` with an in-memory source-byte overlay and safe defaults `allowDirty: false`, `allowProjectPlugins: false`, `codeGeneration: false`)

The browser-safe root `@openfairygui/backend` does **not** redefine transaction grammar, expose `Document`, or implement MCP or any transport-specific wire protocol.

### Browser-safe storage, locking, and fidelity

- **Browser-safe root & storage**: `@openfairygui/backend` is browser-safe. Pure authoring sessions run in memory, while browser editors inject an async storage adapter (OPFS, IndexedDB, ZIP-backed virtual filesystems, or File System Access API bridges) through `createBackendStorageFileSystem(storage)`. Adapters must implement `unlink()` and `rmdir()` so resource/folder mutations can clean up stale files. Adapter-backed `openSession` hydrates primary resource bytes, and `saveSession` writes replacement bytes before removing stale source files.
- **Session locking & serialization**: Browser projects use session-lifetime Web Locks (live peer tabs receive `lock_conflict`, while reload or abrupt termination releases ownership without leaving a `.openfairygui.backend.lock` file; environments without Web Locks must provide `acquireSessionLock()`). The default Node adapter (`@openfairygui/backend/node`) places a token-protected, hashed exclusive lock file in a centralized OS-appropriate per-user local lock directory (`lockStrategy: 'user-local'`, keeping project parent directories clean and compatible with read-only parents and cloud-synced folders; configurable via `lockStrategy: 'beside-project'`, `lockDir`, or `OPENFAIRYGUI_LOCK_DIR`), recovers only valid same-host stale ownership, and rejects project-directory symlinks. Transactions, saves, materialization, and close are serialized per session, and opens/rebindings reserve canonical targets before async I/O.
- **Source fidelity**: Opening an existing project compares it against a UAM round trip through `ProjectWriter`. Projects with unrepresented persisted properties report `uamFidelity: 'unsupported'` with a bounded `uamFidelityReport`, and write attempts fail with `uam_fidelity_unsupported`. `openProjectSession` is only for sessions whose supplied UAM project is authoritative.

## Relationship to other packages

- `@openfairygui/core` owns UAM, I/O, validation, and the transaction kernel
- `@openfairygui/functions` owns the thin stateless app seam and workflow helpers
- `@openfairygui/backend` wraps those layers into a reusable runtime/service boundary

## Example

Browser-safe authoritative UAM project session:

```ts
import { BackendRuntime } from '@openfairygui/backend';

const runtime = new BackendRuntime();
const opened = runtime.openProjectSession({ project: uamProject });
if (!opened.ok) throw new Error(opened.error.message);

const outline = runtime.getProjectOutline({ sessionId: opened.data.sessionId });
if (!outline.ok) throw new Error(outline.error.message);

const validation = runtime.validateSession({ sessionId: opened.data.sessionId });
if (!validation.ok) throw new Error(validation.error.message);

const applied = await runtime.applyTransaction({
	sessionId: opened.data.sessionId,
	expectedRevision: opened.data.revision,
	operations,
});
```

Open an existing project from browser async storage with source-fidelity checks:

```ts
import { BackendRuntime, createBackendStorageFileSystem } from '@openfairygui/backend';

const fileSystem = createBackendStorageFileSystem({
	async readFile(filePath) { return storage.readText(filePath); },
	async readFileRaw(filePath) { return storage.readBytes(filePath); },
	async writeFile(filePath, content) { await storage.writeText(filePath, content); },
	async writeFileRaw(filePath, data) { await storage.writeBytes(filePath, data); },
	async mkdir(dirPath) { await storage.mkdir(dirPath); },
	async readdir(dirPath) { return storage.readdir(dirPath); },
	async exists(filePath) { return storage.exists(filePath); },
	async unlink(filePath) { await storage.remove(filePath); },
	async rmdir(dirPath) { await storage.rmdir(dirPath); },
});

const runtime = new BackendRuntime({ fileSystem });
const opened = await runtime.openSession({ projectPath: 'ExistingProject' });
if (!opened.ok) throw new Error(opened.error.message);
```

Materialize an authoritative UAM project into browser async storage:

```ts
const runtime = new BackendRuntime();
const opened = runtime.openProjectSession({
	project: uamProject,
	storage: { fileSystem, fairyPath: 'NewProject/Project.fairy' },
});
if (!opened.ok) throw new Error(opened.error.message);

const bootstrapped = await runtime.materializeSession({
	sessionId: opened.data.sessionId,
	expectedRevision: opened.data.revision,
	mode: 'fullProject',
	reason: 'workspace_bootstrap',
});
if (!bootstrapped.ok) throw new Error(bootstrapped.error.message);

console.log(bootstrapped.data.writtenPaths);
```

Node file-backed session:

```ts
import { createNodeBackendRuntime } from '@openfairygui/backend/node';

const runtime = createNodeBackendRuntime();
const opened = await runtime.openSession({ projectPath: './MyProject' });
if (!opened.ok) throw new Error(opened.error.message);

const capabilities = runtime.getCapabilities();
console.log(capabilities.data.runtimeOwner);
console.log(capabilities.data.contractVersion);
console.log(capabilities.data.artifact.publishBridge.executionBoundary);
console.log(capabilities.data.compatibilityPolicy.incompatibleChange);

await runtime.closeSession({ sessionId: opened.data.sessionId });
```

Installed offline documentation and generated contract queries (browser-safe, independent of the runtime root):

```ts
import { getInstalledDocumentationIndex, getOpenFairyGuiOperationSchema } from '@openfairygui/backend/docs';

const index = getInstalledDocumentationIndex();
const schema = getOpenFairyGuiOperationSchema('setDisplayNodeProps');
```
