# Update workflow cleanup (page check, duplicates, no photo) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the same daily `actualizar.mjs` run, unpublish AliExpress products whose page no longer exists, keep one copy of products with near-identical names, and unpublish products without a photo.

**Architecture:** Two new pure-ish helpers in `scripts/lib/` (name duplicates, page check). `actualizar.mjs` gains two pre-passes after the AliExpress API pre-pass (pages, then duplicates among survivors) and a single per-product verdict in the existing loop, still with at most one write sequence per product.

**Tech Stack:** Node 22 ESM, `node:test`, global `fetch`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-actualizar-limpieza-design.md`

## Global Constraints

- Nothing is deleted; only unpublish + note. Amazon products untouched.
- Duplicate threshold: word overlap (|A∩B| / |A∪B|) ≥ **0.75**. Kept copy: has photo, then oldest `createdAt`, then smallest `id` (tie-break for stability).
- Duplicate note: `[duplicado de «<kept title>» (<kept id>) <YYYY-MM-DD>]` — never auto-republished.
- Other unpublish notes reuse `MARCA` = `[despublicado por actualizar`: `… <date>: la página de AliExpress no existe]`, `… <date>: sin foto]` (existing `… : la API de AliExpress no lo devuelve]` unchanged). These are auto-republished when the cause is gone.
- Page URL: `https://es.aliexpress.com/item/<id_externo>.html` (overridable with `ALIEXPRESS_PAGINA_URL` prefix for tests), ≥ 2000 ms between page requests (`ALIEXPRESS_PAGINA_PAUSA_MS`).
- Page safeguard: if > **40 %** of checked pages are "no-existe", none is unpublished for that reason.
- Flag `--sin-paginas` skips the page check. `--dry-run` writes nothing.
- A blocked page (captcha, login, 403/429/5xx, network error, timeout 20 s) is "desconocido" and never unpublishes.

## Review Focus

1. AliExpress serves a captcha/"punish" page with HTTP 200 to GitHub's IPs → must be "desconocido", never "no-existe" (Task 2 test).
2. The copy that would be kept is itself gone (API or page) → it must not be kept at the expense of a live copy; grouping only among survivors (Task 3 test).
3. A product unpublished "sin foto" must not be republished just because the API returns it; it is republished once it has a photo (Task 3 test).
4. The same catalog processed in a different order keeps the same copy (Task 1 test).
5. A title that normalizes to no words (e.g. «1 unidad» after dropping filler, or empty) never matches anything (Task 1 test).

---

### Task 1: Name duplicates helper

**Files:**
- Create: `scripts/lib/duplicados.mjs`
- Test: `scripts/lib/duplicados.test.mjs`

**Interfaces:**
- Produces:
  - `palabrasTitulo(titulo: string) -> Set<string>` — lower case, no accents, parenthesized text removed, then `otro modelo`, `\d+\.?\s*(º|er|o)\s*modelo`, numbers/sizes (`\d+…`, `cm`, `ml`, `uds`) and filler (`de del la el los las con y en para por a un una unos unas otro modelo kawaii`) removed; words of ≤ 2 letters dropped.
  - `similitud(a: string, b: string) -> number` (0 when either set is empty).
  - `agruparDuplicados(productos: Array<{id: string, titulo: string, conFoto: boolean, creado: string}>, umbral = 0.75) -> Map<string, string>` — descartado id → conservado id. Transitive groups (union-find); one kept per group by the Global Constraints order.

- [ ] **Step 1: Write the failing tests**
  - `similitud("Alfombrilla de ratón ergonómica con dibujos", "Alfombrilla de ratón ergonómica con dibujos (otro modelo)") === 1`
  - `similitud("Squishy de tarrina de helado y pastel (3.er modelo)", "Squishy de tarrina de helado y pastel (4.º modelo)") === 1`
  - `similitud("Squishy de pollito amarillo", "Squishy de pollito amarillo blandito") >= 0.75`
  - `similitud("Squishy de pato blandito", "Squishy de pato antiestrés") < 0.75`
  - `similitud("Squishy jumbo de bollo de leche", "Squishy gigante de bollo de leche") < 0.75`
  - `similitud("", "x") === 0` and `similitud("1 unidad", "1 unidad")` is defined (no throw).
  - `agruparDuplicados`: three items A (no photo, oldest), B (photo, newer), C (photo, newest) all same name → `{A→B, C→B}`; same input reversed → same map.
  - Chain A~B, B~C (A≁C) → one group, two discarded.

- [ ] **Step 2: Run** `node --test scripts/lib/duplicados.test.mjs` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the three functions in `scripts/lib/duplicados.mjs`.
- [ ] **Step 4: Run** the same command — Expected: all pass.
- [ ] **Step 5: Commit** `feat(actualizar): detectar duplicados por nombre`

### Task 2: AliExpress page check helper

**Files:**
- Create: `scripts/lib/pagina-aliexpress.mjs`
- Test: `scripts/lib/pagina-aliexpress.test.mjs`

**Interfaces:**
- Produces:
  - `clasificarPagina({status: number, url: string, html: string}, id: string) -> "existe" | "no-existe" | "desconocido"`
  - `comprobarPagina(id: string) -> Promise<"existe" | "no-existe" | "desconocido">` — GET with browser User-Agent and `Accept-Language: es-ES`, follows redirects, 20 s timeout, paced ≥ `ALIEXPRESS_PAGINA_PAUSA_MS` (default 2000) between request starts; network error/timeout → "desconocido".

- [ ] **Step 1: Research the not-found markers.** Search the web for what AliExpress shows for removed items (ES/EN wording, error URLs) and for its captcha/punish page markers. Record the chosen markers as constants with a comment citing what they match.
- [ ] **Step 2: Write the failing tests**
  - 404 → "no-existe"; 403, 429, 500 → "desconocido".
  - 200, final url not containing `/item/<id>` and matching the error-page pattern → "no-existe".
  - 200 with body containing the ES and the EN "no longer available" texts → "no-existe".
  - 200 with captcha/punish markers (e.g. `punish`, `x5sec`, `baxia`, `captcha`), even if it also contains a not-found text → "desconocido".
  - 200, url `/item/<id>.html`, body with `og:title` → "existe"; 200 with none of the above → "desconocido".
  - `comprobarPagina` with mocked `fetch` throwing → "desconocido".
- [ ] **Step 3: Run** `node --test scripts/lib/pagina-aliexpress.test.mjs` — Expected: FAIL.
- [ ] **Step 4: Implement** both functions.
- [ ] **Step 5: Run** — Expected: pass.
- [ ] **Step 6: Commit** `feat(actualizar): comprobar si existe la página de AliExpress`

### Task 3: Wire it into `actualizar.mjs`

**Files:**
- Modify: `scripts/actualizar.mjs` (pre-passes after line ~134; per-product verdict in the loop at ~143–242; summary at ~270–279)
- Modify: `.github/workflows/actualizar.yml` (input `sin_paginas`, boolean, default false → `--sin-paginas`)
- Modify: `package.json` (`"test": "node --test \"scripts/**/*.test.mjs\""`), `README.md` (section «Poner al día los productos existentes»)
- Test: `scripts/actualizar.test.mjs` (spawns the script against a local mock HTTP server serving the EmDash routes it uses, `/sync`, and `/item/<id>.html`; asserts on the mock's final state and recorded writes)

**Interfaces:**
- Consumes: `agruparDuplicados`, `palabrasTitulo` (Task 1); `comprobarPagina` (Task 2); existing `escribir`, `quitarMarca`, `despublicadoPorMi`, `tieneFoto`.
- Produces (inside the script): `motivoDespublicar(...)` order = duplicado → no está en la API → página no existe → sin foto (after the photo fill attempt); `null` = keep published (republish if it was unpublished by `MARCA`).

- [ ] **Step 1: Write the failing integration tests** (one mock catalog, one run each):
  - two published products «Alfombrilla de ratón ergonómica con dibujos» (older, photo) and «… (otro modelo)» (newer, photo) → the newer is unpublished with a note starting `[duplicado de «Alfombrilla de ratón ergonómica con dibujos» (`; the older stays published.
  - same pair where the older one's page is 404 → the newer stays published, the older is unpublished with `la página de AliExpress no existe`.
  - product whose page returns a captcha 200 → stays published; summary contains `Páginas sin comprobar: 1`.
  - 3 of 5 pages 404 → none unpublished for page reasons, and the safeguard line is printed.
  - published product without photo and API without image → unpublished with `sin foto`; a product unpublished with `sin foto` whose API now returns an image → photo uploaded and republished, note removed (mock `/media` upload).
  - product unpublished with `sin foto`, still no image → stays unpublished, no write.
  - `--dry-run` → zero PUT/POST recorded; `--sin-paginas` → zero page requests.
- [ ] **Step 2: Run** `node --test scripts/actualizar.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement**: flag parsing; page pre-pass over products present in the API (skipped with `--sin-paginas`), with the 40 % safeguard; duplicate pre-pass over products neither API-gone nor page-gone, excluding ones already carrying a duplicate note, using `conFoto = tieneFoto(data) || Boolean(d.imagen)` and `creado = item.createdAt`; in the loop, one verdict per product, unpublish via a shared helper (PUT notes, then `/unpublish` if published; PUT only if already unpublished and the note changes), republish only when the verdict is `null`. Summary adds `Duplicados: N · Página no existe: N · Sin foto: N · Páginas sin comprobar: N` and one line per duplicate `«descartado» → copia de «conservado»`.
- [ ] **Step 4: Run** `npm test` — Expected: all tests in all files pass; `node --check scripts/actualizar.mjs scripts/importar.mjs` clean.
- [ ] **Step 5: Update** workflow input, `package.json` script and README section.
- [ ] **Step 6: Commit** `feat(actualizar): despublicar duplicados, páginas inexistentes y productos sin foto`
