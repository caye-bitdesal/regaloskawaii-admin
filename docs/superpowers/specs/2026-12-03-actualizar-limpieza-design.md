# Update workflow: page check, duplicates and products without photo

Date: 2026-12-03 · Status: proposed · Builds on the AliExpress rate-limit fix of the same day.

## Why

The catalog has products whose AliExpress page no longer exists, the same product imported
several times under slightly different names, and products without a photo. Only one copy of
each product should stay on the site, and every product shown should be live and have a photo.
All of it should happen in the daily "Update products" workflow, with no separate job.

## Goals

- Unpublish products whose AliExpress page clearly no longer exists.
- Keep a single copy of products with the same or very similar names; unpublish the rest.
- Unpublish products that still have no photo after the update tries to fill it from the API.

## Non-goals / anti-goals

- Nothing is deleted: everything is unpublished with a note, so any mistake can be undone in the panel.
- Amazon products are not touched (as today).
- A blocked page (captcha, login wall, timeout, 403/429/5xx) must never unpublish a product.

## Approaches considered

1. **Everything inside `scripts/actualizar.mjs`, in the same pass** (chosen). One catalog
   read and at most one write per product, as today; adds one page request per product
   (about 10 min per run, within the 120-minute job limit).
2. A separate cleanup script as a second workflow step. Easier to run on its own, but reads
   the catalog again and writes some products twice (about 9 s per EmDash write).

Chosen: 1, by the user.

## Design

Order inside the existing loop, per AliExpress product (published, or unpublished by this
script, as today). The first rule that applies wins, and the product gets one write.

1. **Duplicate by name** (decided before the loop, so it doesn't depend on processing order).
   - Normalize each title: lower case, no accents, drop parenthesized text and "otro modelo",
     "N.º/N.er modelo", sizes and quantities (cm, ml, numbers), and filler words
     (de, con, y, para, kawaii…).
   - Two products are copies if the word overlap (shared words / all words) is ≥ 0.75.
     With today's titles this matches identical names, the "(otro modelo)" / "3.er vs 4.º
     modelo" pairs, and pairs that differ by one word («Squishy de pollito amarillo» /
     «… blandito»).
   - Groups are formed transitively; one product per group is kept: the one with a photo,
     then the oldest (created first). The user asked to remove "the last one"; the
     processing order changes daily, so creation order is used to keep the choice stable.
   - The others are unpublished with the note `[duplicado de «<kept title>» (<id>) <date>]`.
     They are never republished automatically; to bring one back, remove the note and publish.
   - Products already carrying a duplicate note are left alone.
2. **Gone from the API** — unchanged (existing rule and 40 % safeguard).
3. **Page check**: GET `https://es.aliexpress.com/item/<id_externo>.html` with a browser
   User-Agent, at most one request every 2 s.
   - "Gone" only on a clear signal: HTTP 404, or a redirect to AliExpress's not-found /
     item-unavailable page, or the page body saying the item is not available.
   - Anything else (captcha, login, 403/429/5xx, network error) counts as "unknown" and
     changes nothing.
   - If more than 40 % of checked pages are "gone", assume the check is broken and unpublish none.
   - Unpublished with the existing `[despublicado por actualizar <date>: la página de AliExpress no existe]`
     note, so it is republished automatically if a later run finds it live again.
   - `--sin-paginas` flag skips the page check (for local runs or if AliExpress blocks GitHub).
4. **No photo**: after the existing attempt to fill it from the API, if the product still has
   no photo it is unpublished with `[despublicado por actualizar <date>: sin foto]`; it is
   republished automatically once it has one.
5. Otherwise: existing price / link / photo / priority update.

Summary line gains: `Duplicados: N · Página no existe: N · Sin foto: N · Páginas sin comprobar: N`,
and each duplicate is listed as `«removed» → copia de «kept»` so a real variant can be restored.

`--dry-run` shows all of the above without writing.

## Left to the builder

- Exact markers of AliExpress's not-found page: must be confirmed from a GitHub runner
  (first run with `--dry-run`); if every page comes back blocked, the check just reports
  "Páginas sin comprobar" and does nothing.
- The filler-word list, tuned against the current catalog titles.
- Tests with a mock of EmDash and AliExpress, as for the rate-limit fix.
