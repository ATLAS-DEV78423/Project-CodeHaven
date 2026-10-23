### Task 1: Extension manifest, build pipeline, and bundle

**Files:**
- Modify: `apps/desktop-extension/package.json`
- Modify: `apps/desktop-extension/tsconfig.json`
- Create: `apps/desktop-extension/esbuild.config.mjs`
- Create: `apps/desktop-extension/test/bundle.test.ts`
- Modify: `packages/contracts/src/bridge.ts` (+ its test), `packages/contracts/src/index.ts`

**Interfaces:**
- Consumes: the existing `apps/desktop-extension/src/bridge-client/` client.
- Produces:
  - `BRIDGE_SESSION_FILE_NAME = "session.json"` and `bridgeSessionDirectoryName(username: string): string` (returns `codehaven-bridge-<username>`) in `packages/contracts/src/bridge.ts`, re-exported from the barrel.
  - The extension manifest: `main` → `./dist/extension.js`, `engines.vscode` → `^1.140.0`, `contributes` (activity bar container, a tree view, four commands, one configuration property), and the scripts `build` (esbuild) and `watch` (esbuild --watch).
  - `apps/desktop-extension/esbuild.config.mjs` exporting the esbuild options object.
  - `dist/extension.js` — a CommonJS bundle with `vscode` external.

- [ ] **Step 1: Write the failing bundle test**

`apps/desktop-extension/test/bundle.test.ts`:

- Import `build` from `esbuild` and run the bundle programmatically into a temp outfile using the exported options from `esbuild.config.mjs` (override `outfile` and `write: false`).
- Assert the output is non-empty and contains `require("vscode")` — the editor provides that module, so it must stay external.
- Assert the output does NOT contain the string `@codehaven/contracts` — the workspace package must be BUNDLED, not resolved at runtime.
- Assert the output does not contain the string `node_modules` — no dependency is left to be resolved at runtime.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test apps/desktop-extension/test/bundle.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../esbuild.config.mjs`.

- [ ] **Step 3: Add the shared session-file convention to the contracts**

In `packages/contracts/src/bridge.ts`:

```ts
export const BRIDGE_SESSION_FILE_NAME = "session.json";
export function bridgeSessionDirectoryName(username: string): string {
  return `codehaven-bridge-${username}`;
}
```

Re-export both from `packages/contracts/src/index.ts` and update the barrel's expected export list in `packages/contracts/test/index.test.ts`. Add a test in `packages/contracts/test/bridge.test.ts`: `bridgeSessionDirectoryName("ada")` is `"codehaven-bridge-ada"`, and `BRIDGE_SESSION_FILE_NAME` is `"session.json"`.

- [ ] **Step 4: Write the extension manifest**

Rewrite `apps/desktop-extension/package.json` as BOTH the VS Code extension manifest and the workspace package manifest:

```json
{
  "name": "@codehaven/desktop-extension",
  "displayName": "Codehaven",
  "description": "Collaborate with local coding agents in shared, Git-backed sessions.",
  "version": "0.1.0",
  "publisher": "codehaven",
  "license": "UNLICENSED",
  "private": true,
  "type": "module",
  "engines": { "vscode": "^1.140.0" },
  "categories": ["Other"],
  "main": "./dist/extension.js",
  "activationEvents": [],
  "exports": {
    ".": "./src/bridge-client/client.ts",
    "./errors": "./src/bridge-client/errors.ts"
  },
  "contributes": {
    "viewsContainers": {
      "activitybar": [
        {
          "id": "codehaven",
          "title": "Codehaven",
          "icon": "organization"
        }
      ]
    },
    "views": {
      "codehaven": [{ "id": "codehaven.collaboration", "name": "Collaboration" }]
    },
    "commands": [
      { "command": "codehaven.connectBridge", "title": "Connect Local Bridge", "icon": "$(vm-connect)" },
      { "command": "codehaven.disconnectBridge", "title": "Disconnect Local Bridge", "icon": "$(vm-outline)" },
      { "command": "codehaven.signIn", "title": "Sign In", "icon": "$(sign-in)" },
      { "command": "codehaven.openMissionControl", "title": "Open Mission Control", "icon": "$(dashboard)" }
    ],
    "configuration": {
      "title": "Codehaven",
      "properties": {
        "codehaven.bridge.sessionFilePath": {
          "type": "string",
          "default": "",
          "description": "Path to the local bridge session file. Empty uses the default per-user session directory."
        }
      }
    },
    "menus": {
      "view/title": [
        {
          "command": "codehaven.connectBridge",
          "when": "view == codehaven.collaboration",
          "group": "navigation@1"
        }
      ]
    }
  },
  "scripts": {
    "build": "node esbuild.config.mjs",
    "watch": "node esbuild.config.mjs --watch",
    "typecheck": "tsc --build"
  },
  "dependencies": { "@codehaven/contracts": "workspace:*" },
  "devDependencies": {
    "@types/node": "26.6.5",
    "@types/vscode": "1.140.0",
    "esbuild": "0.28.2",
    "typescript": "6.0.3"
  }
}
```

Keep the `exports` map exactly as it is — the integration suite imports the client through it.

- [ ] **Step 5: Write the build pipeline**

`apps/desktop-extension/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist/tsc",
    "tsBuildInfoFile": "dist/tsc/.tsbuildinfo",
    "types": ["node", "vscode"]
  },
  "include": ["src/**/*.ts"]
}
```

`"types": ["node", "vscode"]` is REQUIRED: TypeScript 6 no longer auto-includes `@types` packages, so without it the `vscode` module has no types.

`apps/desktop-extension/esbuild.config.mjs`:

```js
import { build, context } from "esbuild";
import { pathToFileURL } from "node:url";

export const options = {
  entryPoints: ["src/extension.ts"],
  outfile: "dist/extension.js",
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  external: ["vscode"],
  sourcemap: true,
  minify: process.env.NODE_ENV === "production",
  logLevel: "info",
};

const isEntryPoint = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  if (process.argv.includes("--watch")) {
    const ctx = await context(options);
    await ctx.watch();
  } else {
    await build(options);
  }
}
```

The module MUST NOT build when it is merely imported — the test imports it to read `options`. Use the entry-point guard above (`pathToFileURL` comes from `node:url`).

- [ ] **Step 6: Run the checks**

Run: `node --test apps/desktop-extension/test/bundle.test.ts && pnpm --filter @codehaven/desktop-extension build && pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: everything exits 0; `apps/desktop-extension/dist/extension.js` exists.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop-extension packages/contracts pnpm-lock.yaml
git commit -m "feat(extension): add the extension manifest and bundle pipeline"
```

---

