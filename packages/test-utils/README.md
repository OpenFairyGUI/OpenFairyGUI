# @openfairygui/test-utils

Shared test helpers and fixtures for OpenFairyGUI packages.

## Workspace-only package

`@openfairygui/test-utils` is marked `"private": true` and is not published to npm. Packages inside this monorepo depend on it via workspace links (`"@openfairygui/test-utils": "workspace:*"`).

## Exports

```ts
import { getFixtureProjectPath, listFixtureProjects } from '@openfairygui/test-utils';
```

This package intentionally includes fixture projects used by integration tests.

Repository:

- https://github.com/OpenFairyGUI/OpenFairyGUI
