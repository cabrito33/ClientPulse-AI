# Dependency Remediation Report — Group A (DP-25B / CP2-16)

**Status:** Draft for maintainer review (Group A applied; `npm run check` and 32/32 Playwright E2E tests passed)
**Issue:** [#110](https://github.com/cabrito33/ClientPulse-AI/issues/110) (`DP-25` / Story `CP2-16`)
**Origin PR:** [#117](https://github.com/cabrito33/ClientPulse-AI/pull/117) (`chore/cp2-16-dependency-readiness` @ [`26ea93f13d933318568a3b4fd94617ccb2c6a46c`](https://github.com/cabrito33/ClientPulse-AI/commit/26ea93f13d933318568a3b4fd94617ccb2c6a46c))
**Branch:** `chore/cp2-16-dependency-remediation-a`
**Date:** 2027-01-02
**Environment:** Linux (Ubuntu 24.04), Node.js `v22.23.5`, npm `12.2.2`

---

## 1. Executive Summary

This phase applies **exclusively Group A** from [dependency-readiness.md](dependency-readiness.md) using compatible, range-preserving updates without `npm audit fix --force`, `postcss` overrides, Next.js 16, or Group B / Group C changes.

- **Full dependency tree (`npm audit`):** reduced from **13 vulnerabilities** (`1 critical, 4 high, 8 moderate`) to **8 vulnerabilities** (`0 critical, 1 high, 7 moderate`).
- **Production-only tree (`npm audit --omit=dev`):** reduced from **5 vulnerabilities** (`0 critical, 3 high, 2 moderate`) to **2 vulnerabilities** (`0 critical, 1 high, 1 moderate`).
- **All Group A target advisories resolved:** `next` (3 direct advisories, including Edge middleware cookie exposure), `sharp` (3 high), `es-toolkit` (1 high), `semver` (2 moderate on `7.x` and `6.x`), `cross-spawn` (1 critical + 2 high), and `js-yaml` (1 high).
- **Clean install (`npm ci`):** passed (exit `0`). The previously reported `sharp@0.34.5` blocked install-script warning is gone; only `unrs-resolver@1.12.2` remains.
- **Full automated check (`npm run check`):** passed (exit `0`), covering `eslint`, `tsc --noEmit`, `check:use-server`, all 20 `npm run test` sub-suites, and `next build` (`Next.js 15.5.31`).
- **Playwright desktop/mobile E2E (`npm run test:e2e`):** **32 passed / 0 failed** (16 `desktop` + 16 `mobile`, `1.6m`, exit `0`) using local fixtures (`tests/fixtures/server.mjs` and `tests/fixtures/run-next.mjs`) with no real secrets.

---

## 2. Audit Comparison (Before vs. After Group A)

| Scope | Metric | Before (`26ea93f`) | After (Group A) | Delta |
| --- | --- | --- | --- | --- |
| Full (`npm audit`) | Critical | 1 | **0** | -1 |
| Full (`npm audit`) | High | 4 | **1** | -3 |
| Full (`npm audit`) | Moderate | 8 | **7** | -1 |
| Full (`npm audit`) | Low / Info | 0 | 0 | 0 |
| Full (`npm audit`) | **Total** | **13** | **8** | **-5** |
| Prod (`npm audit --omit=dev`) | Critical | 0 | **0** | 0 |
| Prod (`npm audit --omit=dev`) | High | 3 | **1** | -2 |
| Prod (`npm audit --omit=dev`) | Moderate | 2 | **1** | -1 |
| Prod (`npm audit --omit=dev`) | **Total** | **5** | **2** | **-3** |

### 2.1 Resolved Vulnerabilities

| Package | Version Change | Scope | Resolved Advisories |
| --- | --- | --- | --- |
| `next` | `15.5.28` → `15.5.31` | prod | `GHSA-7qx7-33qx-rqx2` (SVG rejection bypass), `GHSA-f3mh-rxg3-f5g2` (HttpOnly cookie exposure on Edge runtime), `GHSA-pc58-hwjq-p385` (cross-client response injection/disclosure) |
| `eslint-config-next` | `15.5.28` → `15.5.31` | dev | Aligned with `next@15.5.31` |
| `sharp` | `0.34.5` → `0.35.6` | prod (optional) | `GHSA-f88m-g3jw-g9cj` (libvips CVEs), `GHSA-rgj7-g3m4-5g8c` (libheif), `GHSA-wq5f-xc86-pv6w` (librsvg CVE-2026-96889) |
| `es-toolkit` | `1.52.0` → `1.54.0` | prod (transitive via `recharts`) | `GHSA-mc5p-3gj7-h877` (`compat` `template` injection) |
| `semver` | `7.8.5` → `7.8.6` | prod & dev | `GHSA-rfgr-cjwv-66j6` (ReDoS in range parsing) |
| `semver` | `6.3.1` → `6.3.2` | dev | `GHSA-rfgr-cjwv-66j6` (ReDoS in range parsing) |
| `cross-spawn` | `7.0.6` → `7.1.2` | dev | `GHSA-ghv9-86vm-4v8m` (critical, Windows batch injection), `GHSA-m6qr-m48x-3xhh` (high), `GHSA-w3gc-668g-rf8f` (high) |
| `js-yaml` | `4.3.2` → `4.4.0` | dev | `GHSA-2xrw-5p2q-h55j` (uncontrolled resource consumption) |

### 2.2 Residual Risks (Out of Scope for Group A)

| Package | Locked | Severity | Scope | Reason Remaining | Planned Disposition |
| --- | --- | --- | --- | --- | --- |
| `postcss` (and cascading `next` flag) | `8.4.31` | High (1) / Moderate (1 cascading) | prod (build-time CSS) | Both `next@15.5.28` and `next@15.5.31` pin exact `"postcss": "8.4.31"`. Clearing it requires either upgrading to `next@16.5.3` (breaking major) or forcing an override. | **Group C** (maintainer decision: Next.js 16 migration PR vs. targeted override test vs. documented risk acceptance). |
| `minimatch` (cascading to 5 `@typescript-eslint/*` packages) | `10.2.6` | Moderate (6 total entries) | dev | `@typescript-eslint/typescript-estree@8.72.0` constrains `minimatch` to `^10.2.2`; fix (`>=11.0.8`) requires updating `@typescript-eslint/*` to `8.79.0`. | **Group B** (separate lint tooling PR). |

---

## 3. Changes Applied & Lockfile Review

### `package.json`
Only two direct declarations were bumped (both patch updates within `^15.5.x`; all other ranges preserved verbatim):
- `"next": "^15.5.28"` → `"^15.5.31"`
- `"eslint-config-next": "^15.5.28"` → `"^15.5.31"`

### `package-lock.json`
47 package entries changed version (no unrelated direct upgrades, no `overrides` added):
- `@next/*` platform/env/eslint-plugin packages: `15.5.28` → `15.5.31` (10 entries) + `next` and `eslint-config-next`
- `sharp` and `@img/sharp-*` platform packages: `0.34.5` → `0.35.6` (with `@img/sharp-libvips-*` `1.2.4` → `1.3.5`, plus two new optional wasm32 entries `@img/sharp-freebsd-wasm32@0.35.6` and `@img/sharp-webcontainers-wasm32@0.35.6`)
- `es-toolkit`: `1.52.0` → `1.54.0`
- `semver`: `7.8.5` → `7.8.6` and nested `6.3.1` → `6.3.2` (3 nested copies)
- `cross-spawn`: `7.0.6` → `7.1.2`
- `js-yaml`: `4.3.2` → `4.4.0`
- `fastq`: `1.20.3` → `1.20.5` (incidental patch update pulled during lockfile resolution)

---

## 4. Verification Results

| Command | Exit Code | Observed Result |
| --- | --- | --- |
| `npm ci` | `0` | Clean install succeeded (`added 379 packages, and audited 380 packages`). Remaining warnings: deprecated `eslint@9.39.5` and 1 blocked install script (`unrs-resolver@1.12.2`). |
| `npm audit` | `1` | 8 vulnerabilities (7 moderate, 1 high, 0 critical) — down from 13. |
| `npm audit --omit=dev` | `1` | 2 vulnerabilities (1 moderate, 1 high, 0 critical) — down from 5 (`postcss@8.4.31` + cascading `next`). |
| `npm run check` | `0` | Passed end-to-end: `lint`, `tsc --noEmit`, `check:use-server`, all 20 `npm run test` scripts (including `test:generation` 38/38, `test:skill` 30/30, `test:docs` 540 links/anchors verified), and `next build` (`Next.js 15.5.31`, compiled in 13.2s, 13 routes, `ƒ Middleware` 94.5 kB). |
| `npm run test:e2e -- --list` | `0` | Listed 32 Playwright tests (16 `desktop` + 16 `mobile` across `app.spec.ts` and `report-review.spec.ts`). |
| `npx playwright install chromium` | `0` | Official browser install succeeded (exit `0`). |
| `npm run test:e2e` | `0` | **32 passed / 0 failed (1.6m)** — all 16 `desktop` (`1440x1000`) and 16 `mobile` (`390x844`, touch) specs passed against local fixtures (`tests/fixtures/server.mjs` and `tests/fixtures/run-next.mjs`) with no real secrets. Repeated `npm audit` and `npm audit --omit=dev` confirmed unchanged counts (8 total / 2 prod). |

---

## 5. Residual `postcss@8.4.31` Evaluation & Resolution Proposal

### 5.1 Actual Exposure in This Repository

The remaining production-tree audit findings are `postcss@8.4.31` (nested under `next@15.5.31`) and the cascading `next` advisory:
- `GHSA-qx2v-qp2m-jg93` (moderate): XSS via unescaped `</style>` in CSS stringify output (`<8.5.10`).
- `GHSA-6g55-p6wh-862q` (high): arbitrary file read/info disclosure via attacker-controlled `sourceMappingURL` in CSS comments (`<=8.5.11`).
- `GHSA-fxqj-rqcc-2cmp` (moderate): incomplete fix of `GHSA-6g55-p6wh-862q` when `from` is unset (`<=8.5.22`).
- `GHSA-r28c-9q8g-f849` (high): path traversal in previous source map auto-loading (`<=8.5.17`).

**Practical exposure assessment:** **Low in current architecture.** ClientPulse AI does **not** compile untrusted user-supplied CSS at runtime, does not accept user-supplied `sourceMappingURL` comments, and only invokes PostCSS during trusted build-time asset compilation. `@tailwindcss/postcss@4.3.3` already resolves `postcss@8.5.31` (patched).

### 5.2 Comparison of Resolution Options

| Option | Eliminates `postcss` Audit? | Compatibility / Risk | Scope / Approval Needed |
| --- | --- | --- | --- |
| **1. Compatible patch inside Next.js 15.x** | **No** (`next@15.5.31` pins exact `"postcss": "8.4.31"`) | Zero breaking risk; already applied in Group A. | Already complete in this PR. |
| **2. Targeted `overrides` forcing `postcss` to `8.5.31` under `next`** | **Yes** (would clear `postcss` and cascading `next` findings if npm resolves cleanly) | **Low-to-medium compatibility risk.** Bypasses Next.js's exact pinned version; requires verifying CSS output, Tailwind v4 compilation, source maps, `npm run check`, and `npm run test:e2e`. Must be re-evaluated on every Next.js patch. | **Interim option.** Not authorized or applied in this phase; requires explicit maintainer approval before adding to `package.json`. |
| **3. Upgrade to Next.js 16 (`16.5.3`)** | **Yes** (`next@16.5.3` pins patched `"postcss": "8.5.23"`) | **High effort / breaking major risk.** Requires full Next.js 16 migration review (middleware/config/app router deprecations), aligning `eslint-config-next@16.5.3`, and full regression testing (`npm run check` + Playwright desktop/mobile). | **Long-term option.** Must be a separately estimated and approved PR (**Group C**). |

### 5.3 Technical Recommendation

1. **Keep Group A (PR #119) scoped as-is:** `npm run check` and all **32/32 Playwright desktop/mobile E2E tests** pass on `next@15.5.31` with zero critical vulnerabilities remaining.
2. **Short-term recommendation for `postcss`:** Approve a **separate, isolated PR** to test Option 2 (a scoped `overrides` entry for `next.postcss: "8.5.31"`) **only if** zero production audit findings are required before a Next.js 16 migration. Otherwise, document risk acceptance for build-time-only `postcss@8.4.31` until the Next.js 16 migration is scheduled.
3. **Long-term recommendation:** Plan **Option 3 (Next.js 16.5.3)** as a dedicated, separately estimated migration PR (**Group C**) and **Group B** (`@typescript-eslint/*` `8.79.0` for dev-only `minimatch`) as a separate lint-tooling PR.

---

## 6. Scope & Safety Confirmation

- No Next.js 16 upgrade performed.
- No Group B (`@typescript-eslint/*` / `minimatch`) or Group C (`postcss` override, major bumps) changes performed.
- No `npm audit fix --force` executed.
- No merge, deployment, or production change performed.
