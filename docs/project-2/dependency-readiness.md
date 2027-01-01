# Dependency Audit Triage and Readiness Report (DP-25 / CP2-16)

**Status:** Draft for maintainer review (audit and remediation proposal; no dependency mutations applied yet)
**Issue:** [#110](https://github.com/cabrito33/ClientPulse-AI/issues/110) (`DP-25` / Story `CP2-16`)
**Branch:** `chore/cp2-16-dependency-readiness`
**Base commit:** [`86ffbba579642a343595c6bdc4bd63b030907e5d`](https://github.com/cabrito33/ClientPulse-AI/commit/86ffbba579642a343595c6bdc4bd63b030907e5d) (`docs/cp2-06-reporting-skill`)
**Date:** 2027-01-01
**Environment:** Linux (Ubuntu 24.04), Node.js `v22.23.5`, npm `12.2.2`

---

## 1. Executive Summary

A read-only dependency audit was executed against the baseline commit `86ffbba579642a343595c6bdc4bd63b030907e5d`.

- **Clean install (`npm ci`):** Passed (exit `0`). Added 379 packages, audited 380 packages (456 total lockfile entries: 73 prod, 349 dev, 85 optional).
- **Full dependency tree (`npm audit`):** **13 vulnerabilities** — **1 critical, 4 high, 8 moderate** (0 low, 0 info).
- **Production-only tree (`npm audit --omit=dev`):** **5 vulnerabilities** — **0 critical, 3 high, 2 moderate** (0 low, 0 info).
- **Outdated direct dependencies (`npm outdated`):** 15 of 19 declared direct dependencies have newer releases (8 within current semver ranges, 7 major/minor outside current ranges).
- **No upgrades were applied in this PR.** All proposed remediations are grouped below for maintainer review and approval before modifying `package.json` or `package-lock.json`, avoiding indiscriminate upgrades or `npm audit fix --force`.
- **Gate status for live exposure (CP2-16):** **Blocked for affected live use** until the approved production remediation group (specifically `next@15.5.31`, `sharp@0.35.6`, and a maintainer decision on `postcss` `8.4.31` pinned by Next.js 15) is implemented and validated.
- **Verification suite:** `npm run lint`, `npx tsc --noEmit`, `npm run check:use-server`, `npm run test` (all 20 sub-suites, including `test:skill` and `test:docs`), and `npx cross-env NEXT_DIST_DIR=.next-check next build` all passed with exit code `0`. Playwright E2E (`npm run test:e2e`) was **not run** because no browser binaries are installed in this environment.

---

## 2. Manifest vs. Lockfile Analysis

Key metadata from `package.json` and `package-lock.json`:

- Lockfile format: `lockfileVersion: 3`, `requires: true`, 457 entries in `packages` (including root `""`).
- Direct dependencies: 8 production dependencies (`dependencies`), 11 development dependencies (`devDependencies`).
- **Notable lockfile `dev` flag quirk:** `@playwright/test@1.65.1` and `@types/react@19.3.0` are declared in `devDependencies`, yet their entries in `package-lock.json` omit `"dev": true` because:
  - `next@15.5.28` declares `@playwright/test: ^1.51.1` as a peer dependency.
  - `lucide-react@1.60.0` and `react-redux` (via `recharts@3.10.1`) declare `@types/react` as a peer dependency.
  - Neither package is reported as vulnerable, but maintainers should be aware of this when reading `--omit=dev` counts.
- **Install script warnings (`npm ci`):** npm 12 blocked install scripts for 2 packages not covered by `allowScripts`:
  - `sharp@0.34.5` (`install: node install/check.js || npm run build`)
  - `unrs-resolver@1.12.2` (`postinstall: node postinstall.js`)
- **Deprecation warning:** `eslint@9.39.5` reports *"This version is no longer supported. Please see https://eslint.org/version-support for other options."*

### Direct Dependency Inventory (`package.json` vs. `package-lock.json` vs. `npm outdated`)

| Package | Scope | Declared | Locked | Wanted | Latest | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `@supabase/ssr` | prod | `^0.5.2` | `0.5.2` | `0.5.2` | `0.12.7` | Multiple minor bumps behind; review separately |
| `@supabase/supabase-js` | prod | `^2.49.1` | `2.119.0` | `2.121.0` | `2.121.0` | Minor update available |
| `clsx` | prod | `^2.1.1` | `2.1.1` | `2.1.1` | `2.1.1` | Up to date |
| `lucide-react` | prod | `^1.60.0` | `1.60.0` | `1.98.0` | `1.98.0` | Minor update available |
| `next` | prod | `^15.5.28` | `15.5.28` | `15.5.31` | `16.5.3` | **Security patch `15.5.31` available**; `16.x` is major |
| `react` | prod | `19.1.0` | `19.1.0` | `19.1.0` | `19.3.1` | Exact pin; minor updates available |
| `react-dom` | prod | `19.1.0` | `19.1.0` | `19.1.0` | `19.3.1` | Exact pin; keep aligned with `react` |
| `recharts` | prod | `^3.10.1` | `3.10.1` | `3.11.3` | `3.11.3` | Minor update available; keeps `es-toolkit: ^1.39.3` |
| `@eslint/eslintrc` | dev | `^3` | `3.3.7` | `3.3.7` | `3.3.7` | Up to date (pulls `js-yaml@4.3.2`) |
| `@playwright/test` | dev | `1.65.1` | `1.65.1` | `1.65.1` | `1.66.1` | Exact pin; minor update available |
| `@tailwindcss/postcss` | dev | `^4` | `4.3.3` | `4.3.5` | `4.3.5` | Patch update available |
| `@types/node` | dev | `^20` | `20.19.43` | `20.19.43` | `26.6.12` | Major versions behind runtime Node `22.x` |
| `@types/react` | dev | `^19` | `19.3.0` | `19.3.4` | `19.3.4` | Patch update available |
| `@types/react-dom` | dev | `^19` | `19.3.0` | `19.3.0` | `19.3.0` | Up to date |
| `cross-env` | dev | `^10.1.0` | `10.1.0` | `10.1.0` | `10.1.0` | Up to date (pulls `cross-spawn@7.0.6`) |
| `eslint` | dev | `^9` | `9.39.5` | `9.39.5` | `10.17.0` | **Deprecated**; `10.x` is a major upgrade |
| `eslint-config-next` | dev | `^15.5.28` | `15.5.28` | `15.5.31` | `16.5.3` | Keep aligned with `next` |
| `tailwindcss` | dev | `^4` | `4.3.3` | `4.3.5` | `4.3.5` | Patch update available |
| `typescript` | dev | `^5` | `5.9.3` | `5.9.3` | `7.1.2` | Major upgrade requires separate evaluation |

---

## 3. Vulnerability Triage: Production vs. Development

### 3.1 Production Runtime / Framework Risks (`npm audit --omit=dev`: 5 total)

| Package (Locked) | Severity | Direct? | Dependency Path | Advisories | Vulnerable Range | Actual Exposure in This Repo |
| --- | --- | --- | --- | --- | --- | --- |
| `next` (`15.5.28`) | Moderate | Yes | root | `GHSA-7qx7-33qx-rqx2` (SVG rejection bypass in image optimization), `GHSA-f3mh-rxg3-f5g2` (HttpOnly cookie exposure via internal header on Edge runtime routes), `GHSA-pc58-hwjq-p385` (cross-client response injection/disclosure in self-hosted Next.js forwarding fetched responses) | `<=15.5.28` | **Relevant.** `src/middleware.ts` runs on Next.js Edge runtime by default (94.5 kB Middleware bundle built) and handles Supabase auth cookies. No `next/image` or `<Image>` usage was found in `src/`. Self-hosted forwarding exposure depends on deployment topology. |
| `postcss` (`8.4.31`) | High | No | `next@15.5.28 -> postcss@8.4.31` | `GHSA-qx2v-qp2m-jg93` (moderate, XSS via unescaped `</style>`), `GHSA-6g55-p6wh-862q` (high, arbitrary `.map` read via `sourceMappingURL`), `GHSA-fxqj-rqcc-2cmp` (moderate, incomplete fix when `from` is unset), `GHSA-r28c-9q8g-f849` (high, path traversal in previous source map auto-loading) | `<=8.5.22` | **Low-to-moderate practical risk in this repo, build-time CSS processing.** Application does not expose an untrusted CSS compiler or accept user-supplied `sourceMappingURL` inputs. However, `next@15.5.28` and `next@15.5.31` both pin exact `postcss: "8.4.31"`. Note: `@tailwindcss/postcss@4.3.3` already uses `postcss@8.5.31` (patched). |
| `sharp` (`0.34.5`) | High | No (optional) | `next@15.5.28 -> sharp@0.34.5` | `GHSA-f88m-g3jw-g9cj` (libvips CVEs), `GHSA-rgj7-g3m4-5g8c` (libheif), `GHSA-wq5f-xc86-pv6w` (librsvg CVE-2026-96889) | `<0.35.5` | **Low current exposure.** No `next/image` or direct `sharp` imports exist in `src/`. Material risk would increase if untrusted image uploads or `/_next/image` optimization are enabled in production. |
| `es-toolkit` (`1.52.0`) | High | No | `recharts@3.10.1 -> es-toolkit@1.52.0` | `GHSA-mc5p-3gj7-h877` (`compat` `template` compiles attacker-controlled options into executable source) | `>=1.26.0 <1.53.1` | **Low practical exposure.** Code inspection of `node_modules/recharts/` confirms `recharts` imports `es-toolkit/compat/*` helpers (`omit`, `get`, `maxBy`, `sumBy`, `range`, `minBy`, `isEqual`, `last`, etc.), and **no import of `es-toolkit/compat/template`** exists in `recharts` or `src/`. |
| `semver` (`7.8.5`) | Moderate | No | `next@15.5.28 -> sharp@0.34.5 -> semver@7.8.5` (also dev via `@typescript-eslint/*` and `eslint-import-resolver-typescript`) | `GHSA-rfgr-cjwv-66j6` (ReDoS in range parsing) | `>=7.0.0 <7.8.6` | **Low practical exposure.** Not invoked with untrusted user-supplied semver ranges at runtime. |

### 3.2 Development / Build / Lint Tooling Risks (8 additional findings in full `npm audit`)

| Package (Locked) | Severity | Dependency Path | Advisories | Vulnerable Range | Actual Exposure in This Repo |
| --- | --- | --- | --- | --- | --- |
| `cross-spawn` (`7.0.6`) | **Critical** (plus 2 High) | `cross-env@10.1.0 -> cross-spawn@7.0.6` and `eslint@9.39.5 -> cross-spawn@7.0.6` | `GHSA-ghv9-86vm-4v8m` (critical, Windows batch command injection), `GHSA-m6qr-m48x-3xhh` (high, Windows backslash arg injection), `GHSA-w3gc-668g-rf8f` (high, Windows command injection) | `>=7.0.0 <7.1.1` | **Dev-only, Windows-specific.** High priority for developer workstations running Windows, since `npm run check` invokes `cross-env` and `eslint`. No production runtime exposure. |
| `js-yaml` (`4.3.2`) | High | `@eslint/eslintrc@3.3.7 -> js-yaml@4.3.2` | `GHSA-2xrw-5p2q-h55j` (Uncontrolled Resource Consumption) | `>=4.0.0 <4.3.3` | **Dev-only.** Used solely by ESLint config loading. No production runtime exposure. |
| `minimatch` (`10.2.6`) | Moderate | `eslint-config-next@15.5.28 -> @typescript-eslint/parser@8.72.0 -> @typescript-eslint/typescript-estree@8.72.0 -> minimatch@10.2.6` | `GHSA-g3hv-75wg-m249` (globparts DoS), `GHSA-c859-jr93-m5j4` (`escape()` mismatch) | `>=7.0.0 <11.0.8` | **Dev-only.** Bubbles up into 5 reported advisories for `@typescript-eslint/{typescript-estree,parser,type-utils,eslint-plugin,utils}`. No production runtime exposure. |
| `semver` (`6.3.1`) | Moderate | `eslint-plugin-import@2.32.0`, `eslint-plugin-react@7.37.5`, `node-exports-info@1.6.2` | `GHSA-rfgr-cjwv-66j6` (ReDoS in range parsing) | `>=6.0.0 <6.3.2` | **Dev-only.** Same advisory family as `semver@7.8.5` above, on the 6.x branch. |

*(Note: `minimatch@3.1.5` is also installed under `@eslint/eslintrc`, `eslint`, `eslint-plugin-import`, `eslint-plugin-jsx-a11y`, and `eslint-plugin-react`, but is outside the reported `7.0.0 - 11.0.7` advisory range.)*

---

## 4. Compatibility Analysis of Remediation Options

Registry metadata was checked with `npm view` (note: `npm audit fix --dry-run --json` could not complete in this sandbox because npm rejected a remote tarball URL for `@tailwindcss/oxide-wasm32-wasi-4.3.3.tgz` with `EALLOWREMOTE`).

1. **`next` (`15.5.28` → `15.5.31`) + `eslint-config-next` (`15.5.28` → `15.5.31`)**
   - **Compatibility:** Patch upgrade within existing `^15.5.28` range. Non-breaking.
   - **Fixes:** All 3 direct `next` advisories (`GHSA-7qx7-33qx-rqx2`, `GHSA-f3mh-rxg3-f5g2`, `GHSA-pc58-hwjq-p385`).
   - **Important limitation:** `next@15.5.31` **still pins `"postcss": "8.4.31"`**. The 4 `postcss` advisories will **not** be cleared by this patch alone.
   - **Major alternative:** `next@16.5.3` pins `"postcss": "8.5.23"` (patched), but Next.js 16 is a **major upgrade** requiring explicit scope approval, migration review (including middleware/proxy and config changes), and full regression testing.

2. **`sharp` (`0.34.5` → `0.35.6`)**
   - **Compatibility:** Both `next@15.5.28` and `next@15.5.31` declare `sharp: "^0.34.3 || ^0.35.5"` in `optionalDependencies`. So `0.35.6` is already range-compatible with Next.js 15.5.x.
   - **Fixes:** All 3 high `sharp` advisories (`GHSA-f88m-g3jw-g9cj`, `GHSA-rgj7-g3m4-5g8c`, `GHSA-wq5f-xc86-pv6w`).

3. **`es-toolkit` (`1.52.0` → `1.54.0` or `>=1.53.1`)**
   - **Compatibility:** `recharts@3.10.1` (and `3.11.3`) declares `es-toolkit: "^1.39.3"`. Lockfile refresh within range resolves `>=1.53.1` with no major version change.
   - **Fixes:** `GHSA-mc5p-3gj7-h877` (high).

4. **`semver` (`7.8.5` → `7.8.6`, `6.3.1` → `6.3.2`)**
   - **Compatibility:** Patch updates inside existing parent ranges (`^7.7.3` and `^6.3.1`).
   - **Fixes:** Both `GHSA-rfgr-cjwv-66j6` moderate findings (prod & dev).

5. **`cross-spawn` (`7.0.6` → `7.1.2`)**
   - **Compatibility:** `cross-env@10.1.0` and `eslint@9.39.5` both declare `cross-spawn: "^7.0.6"`. Patch/minor update `7.1.2` satisfies `^7.0.6` (avoid `8.0.0`, which is a major bump).
   - **Fixes:** Critical and high Windows command/argument injection advisories (`GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f`).

6. **`js-yaml` (`4.3.2` → `4.4.0`, min fix `4.3.3`)**
   - **Compatibility:** `@eslint/eslintrc@3.3.7` declares `js-yaml: "^4.3.2"`. `4.4.0` satisfies `^4.3.2` (avoid `5.x` major).
   - **Fixes:** `GHSA-2xrw-5p2q-h55j` (high).

7. **`minimatch` (`10.2.6` → `11.0.33`) via `@typescript-eslint/*` (`8.72.0` → `8.79.0`)**
   - **Compatibility:** `@typescript-eslint/typescript-estree@8.72.0` requires `minimatch: "^10.2.2"` (max `10.2.6`). Moving to `>=11.0.8` requires updating `@typescript-eslint/typescript-estree` (and paired `@typescript-eslint/*` packages) to `8.79.0`, which declares `minimatch: "^11.0.1"`.
   - **Fixes:** Both `minimatch` advisories and all 5 cascading `@typescript-eslint/*` moderate findings.

---

## 5. Proposed Remediation Groups (For Maintainer Approval)

To follow the scoped DP-25 strategy without indiscriminate upgrades or `npm audit fix --force`, updates are split into three separately reviewable groups:

### Group A — Recommended First PR (Low-Risk, Same-Range Security Patches)
**Scope:**
- Update `next` and `eslint-config-next` from `15.5.28` → `15.5.31` (exact aligned patch).
- Refresh lockfile entries within declared ranges:
  - `sharp`: `0.34.5` → `0.35.6`
  - `es-toolkit`: `1.52.0` → `1.54.0` (or `>=1.53.1`)
  - `semver`: `7.8.5` → `7.8.6` and `6.3.1` → `6.3.2`
  - `cross-spawn`: `7.0.6` → `7.1.2`
  - `js-yaml`: `4.3.2` → `4.4.0` (or `>=4.3.3`)
- **Expected impact:** Clears `next` (3 advisories, including Edge middleware cookie exposure), `sharp` (3 high), `es-toolkit` (1 high), `semver` (2 moderate), `cross-spawn` (1 critical + 2 high), and `js-yaml` (1 high).
- **Requires approval before applying:** Yes (per issue #110: *"Maintainer review, approved upgrade scope"*).

### Group B — Follow-Up PR (Lint Tooling / `minimatch` 11.x)
**Scope:**
- Update `@typescript-eslint/*` from `8.72.0` → `8.79.0` (or evaluate `eslint` 10.x migration separately because `eslint@9.39.5` is now deprecated).
- **Expected impact:** Clears `minimatch` and the 5 cascading `@typescript-eslint/*` moderate advisories.

### Group C — Separate Major / Override Evaluation (`postcss` & Outdated Majors)
**Scope (requires explicit architecture/scope decision):**
- **Option C1 (recommended long-term):** Plan a dedicated PR to upgrade `next` and `eslint-config-next` from `15.5.x` → `16.5.3` (which pins patched `postcss@8.5.23`), paired with full build and Playwright E2E regression testing.
- **Option C2 (interim alternative if Next.js 16 is deferred):** Test a targeted `overrides` entry forcing `postcss` to `8.5.31` under `next@15.5.31` and document whether the build/CSS output remains identical. **Do not apply without maintainer sign-off and regression testing.**
- **Separately estimated non-security major/minor upgrades:** `@supabase/ssr` (`0.5.2` → `0.12.7`), `react` / `react-dom` (`19.1.0` → `19.3.1`), `eslint` (`9.39.5` → `10.17.0`), `typescript` (`5.9.3` → `7.1.2`), `@types/node` (`20.19.43` → `26.6.12`).

---

## 6. Observed Verification Results

All commands below were executed on the unmodified baseline commit `86ffbba579642a343595c6bdc4bd63b030907e5d`.

| Command | Exit Code | Observed Result |
| --- | --- | --- |
| `npm ci` | `0` | Added 379 packages, audited 380 packages; warnings for deprecated `eslint@9.39.5` and 2 blocked install scripts (`sharp@0.34.5`, `unrs-resolver@1.12.2`). |
| `npm audit` | `1` | 13 vulnerabilities: 8 moderate, 4 high, 1 critical. |
| `npm audit --omit=dev` | `1` | 5 vulnerabilities: 2 moderate, 3 high, 0 critical (`es-toolkit`, `next`, `postcss`, `semver`, `sharp`). |
| `npm outdated` | `1` | 15 outdated direct dependencies (details in Section 2). |
| `npm run lint` | `0` | ESLint completed with no errors. |
| `npx tsc --noEmit` | `0` | TypeScript typecheck passed with no errors. |
| `npm run check:use-server` | `0` | All `'use server'` files passed validation. |
| `npm run test` | `0` | All 20 test scripts passed, including `test:generation` (38/38 passed), `test:skill` (30/30 passed), and `test:docs` (540 local links and anchors verified). |
| `npx cross-env NEXT_DIST_DIR=.next-check next build` | `0` | Next.js `15.5.28` compiled successfully in 17.3s, generated 13 static/dynamic routes and `ƒ Middleware` (94.5 kB). Minor webpack cache warning about serializing big strings (`115kiB`, `272kiB`). |
| `npm run test:e2e` | Not run | Skipped because no Playwright browser binaries are installed (`~/.cache/ms-playwright` does not exist in this sandbox). Must be executed on CI/workstation with browsers before approving any dependency upgrade PR. |

---

## 7. Next Steps for Approval

1. Maintainer reviews and approves **Group A** scope (`next@15.5.31`, `eslint-config-next@15.5.31`, plus same-range lockfile refreshes for `sharp`, `es-toolkit`, `semver`, `cross-spawn`, and `js-yaml`).
2. Maintainer decides between **Option C1** (Next.js 16 migration PR) vs. **Option C2** (temporary `postcss` override test) vs. documented risk acceptance for the build-time `postcss@8.4.31` advisories.
3. Keep `CP2-16` live-exposure gate open until Group A (and the `postcss` disposition) is merged and validated with `npm run check` and Playwright desktop/mobile E2E (`npm run test:e2e`).
4. No merge, deployment, production change, or `npm audit fix --force` was performed as part of this task.
