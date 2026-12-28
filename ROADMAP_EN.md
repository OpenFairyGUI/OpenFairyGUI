# OpenFairyGUI Roadmap

[中文](./ROADMAP.md)

> **Status: directional reference, not a release commitment.** This document reflects the repository state after `v0.16.0`. Shipped capabilities are defined by the [Changelog](./CHANGELOG.md) and the [documentation](./docs/en/README.md); `docs/` describes only the current implementation, while direction and scope boundaries live in this file.

## Scope and non-goals

OpenFairyGUI focuses on **the headless FairyGUI project toolchain and runtime-neutral foundational contracts** across 6 published packages (`core`, `functions`, `backend`, `cli`, `mcp`, and `preview-kit`; see [Packages & Tools](./docs/en/guide/packages.md)).

The following areas are explicitly out of scope for the core repository:

- **Full visual renderers and editor shells**: Pixel-level canvas rendering, desktop Studio workflows, design hand-off, AI asset generation, and visual regression platforms are handled downstream by [FairyGUI Maker](https://github.com/OpenFairyGUI/FairyGUI-Maker) ([website](https://maker.fairygui.dev/en/)) and [FairyGUI Editor Online](https://github.com/OpenFairyGUI/FairyGUI-Editor-Online). The core repository maintains the headless pipeline and runtime-neutral primitives such as `compileComponentPreview` and `@openfairygui/preview-kit`.
- **Lossless source decompilation of third-party published packages**: `restore` is a scoped local disaster-recovery path for trusted artifacts only; see [Published Project Restore Limitations](./docs/en/published-project-restore-limitations.md).
- **Compatibility with desktop FairyGUI Editor UI plugins**: The publish pipeline loads only Node publish plugins that declare the explicit `"openfairygui"` manifest marker and silently skips official `main.lua` / `main.js` editor plugins; see [Publish Plugins](./docs/en/publish-plugins.md).

## Versioning and branching rules

| Type | Rule |
|---|---|
| `patch` (`0.x.y`) | Bug fixes, security updates, and dependency range fixes only. No new features and no public API or contract changes. Released as needed. |
| `minor` (`0.x.0`) | Driven by discrete themes or downstream needs and released once verified, with no fixed calendar train. Breaking changes land only in minor releases and include migration notes in the bilingual changelogs. |
| Prereleases (`-rc.N`) | Off by default. Published to the npm `next` dist-tag and GitHub prereleases only when external hosts need early verification of significant breaking changes; the release workflow automatically advances `next` after a stable release. |

The repository uses a single-trunk model: features and fixes merge into `main` via PR and are tagged directly on `main` to trigger the [release workflow](./.github/workflows/release.yml) (see the [development guide](./docs/en/guide/development.md#release-runbook) for the full runbook). Only create a temporary `release/0.x` branch from a tag when patching an already-released minor while `main` carries unpublished breaking changes; land the fix on `main` first, then cherry-pick it over.

## Current focus (Now)

`v0.16.0` shipped multi-document component-scoped save/revert, 52 formal UAM authoring and governance operations, browser-safe code generation, `@openfairygui/preview-kit` ancestor mask clipping, MCP `afterCall` and client-metadata stripping helpers, and pure in-memory Core `.fui`/audio/project-graph helpers. **There is currently no fixed feature list pre-scheduled for `v0.17.0`**; the repository is in a stabilization and demand-driven maintenance phase:

- Track and fix protocol, publish, and runtime issues reported by downstream hosts (FairyGUI Maker, FairyGUI Editor Online) and the community.
- Gather real-world consumer feedback on `BACKEND_CONTRACT_VERSION = 6.0.0` (Capability Schema `23`), the hardened publish plugin protocol, and `@openfairygui/preview-kit` to guide future stabilization.

## Potential directions (demand-driven)

The items below are unscheduled and move into implementation only when their triggering conditions are met:

| Direction | Current state | Scheduling trigger |
|---|---|---|
| `@openfairygui/preview-kit` maturation | Initially released in `v0.15.0` with zero-DOM bounds, hit testing, canvas interaction math, and Gear/Transition evaluation. | Expand edge-case coverage and converge the public API based on integration feedback from downstream visual editors and previewers. |
| Multi-engine publish and codegen expansion | 7 of the 18 official `ProjectType` targets have Tier 1 support (Unity, Layabox, CocosCreator, ThreeJS, Egret, Cocos2dx, and Unreal; 5 support `publishBrowser()`), alongside pluggable `CodegenEmitter` extensions. | Promote additional engines or add built-in code generators when concrete downstream demand exists alongside verifiable pinned official reference fixtures. |
| Real-model evaluation baselines and task coverage | 11 deterministic `reference` tasks gate CI; only a historical `v0.8.0` Codex baseline exists, Claude `--bare` isolation requires dedicated API/provider credentials, and image editing, complex components, and browser OPFS interactions are not yet covered ([evaluation guide](./docs/en/guide/agent-evaluations.md)). | Refresh dual-client baselines and expand tasks when an isolated environment with dedicated credentials is available or when contracts change significantly for agent workflows. |

## Toward 1.0 stability

The project remains in `0.x` evolution and will plan a `1.0.0` freeze and migration window once the following milestones are met:

- **Core contract convergence**: UAM, Backend, and MCP contracts (currently `6.0.0` / Capability Schema `23`) hold steady across multiple downstream host releases without frequent structural breaking changes.
- **Per-package stability boundaries**: Clear frozen-versus-experimental boundaries across the core 5 packages (`core`, `functions`, `backend`, `cli`, `mcp`), the newer `@openfairygui/preview-kit`, and the publish plugin protocol.
- **Public migration window**: Publish `-rc.N` prereleases ahead of `1.0.0` so external hosts have time to verify and migrate.

## Maintaining this file

- Update only when project scope, release rules, potential directions, or 1.0 milestones materially change; **do not mechanically bump version numbers or roll unscheduled items forward on every release**.
- Link existing issues or PRs where applicable; never present under-evidenced or undecided ideas as shipped commitments.
- Keep `ROADMAP.md` and `ROADMAP_EN.md` in sync with matching heading structure and items.
