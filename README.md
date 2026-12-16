# iFixit Repair Scores Site

Python 3.13 project that builds a JSON with device repairability information from the iFixit API. A separate gh-pages branch hosts the static website and the generated JSON.

- Data source: iFixit API v2.0
- Backend (master branch): Python only
- Frontend (gh-pages branch): vanilla HTML/JS/CSS
- Deployment: GitHub Pages via Actions

Workflows:
- build-json-to-pages.yml: builds devices_with_scores.json and commits it directly to the gh-pages branch (manual dispatch or daily at 03:00 UTC).
- pages.yml: deploys the gh-pages branch to GitHub Pages when files there change.
- ci.yml: runs Ruff and Python regression tests on master.

Local run example:
- python src/fetch_device_data.py --categories "iPhone" "Android Phone" --scores-output devices_with_scores.json
- iFixit API reads share one request budget across workers and retries, capped at 128 requests per second by default with up to 32 workers. Use `--api-rate 4` for the previous conservative ceiling, or select another ceiling such as 16 or 64. A 429 response applies `Retry-After` to all workers, halves the rate, and recovers gradually after successful responses. Every device and variant is still fetched on every import; no stale device cache is substituted.
- The quality report includes API request counts, configured/current rate and observed throttling, so production timings can be compared with the actual request budget.
- Manual runs of **Build JSON to gh-pages** accept a positive numeric rate ceiling, including 16, 32, 64 or 128. Scheduled runs use 128 as their ceiling, with the same automatic throttling response. Concurrency remains capped at 32 connections even for higher ceilings; the script rejects zero, negative and non-finite rates before contacting the source.
- Correlated 429 replies from already-running requests cause one rate reduction per shared cooldown, rather than one reduction per thread. Recovery stays below the observed failing rate for the remainder of the import, avoiding repeated acceleration back into the same limit.

Rubric maintenance:
- Rubric tables are fetched from the wiki JSON API (`contents_rendered`), avoiding the themed HTML page and its inline CSS/scripts.
- The daily build probes version numbers 1.0 through 10.9 (one minor digit), including gaps.
- New criteria are added automatically when the source scoring table uses the existing layout.
- Missing previously published versions or an unrecognized scoring table fail the build and preserve the previous rubric output.
- Python regression tests: `PYTHONPATH=src python -m unittest discover -s tests -v`.
- Before publishing, the daily workflow runs browser checks for every generated version, including its details dialog, sorting, and a simulated future criterion. Changes to iFixit's URL scheme, version numbering, or table layout may require a parser update.

French score matching:
- Production fetches use the public WooCommerce Store API, selecting only product identity, description fields and score data. The current 601-product catalogue takes seven product pages of up to 100 items plus one category lookup, instead of 38 themed HTML pages. Product IDs, source URLs, category count and pagination totals are verified before replacement. The HTML reader remains available for independent parity checks.
- The French index and iFixit's score use different methods; differences between them are expected and are never treated as conflicts.
- Each category imports `/wikis/CATEGORY/{title}/topic_variants`, its local `model_number` fields, and explicit model labels in the identification section. Every named regional variant and variant ID is retained; an unnamed variant is not treated as a model identifier.
- Exact model numbers take precedence when available. The French score records only the model numbers actually present in its source entries, not every region listed by iFixit. Network variants, hardware suffixes such as U/U1, and iPhone SE generations remain distinct. No fuzzy matching is used.
- `model_identification` stores codes, full variant names including regions/Dual-SIM, endpoint availability, and reference URLs. Manufacturer-verified fallbacks in `data/verified_model_numbers.json` cover categories with incomplete API metadata.
- Variant requests share the existing rate limiter. Unsupported code formats remain in the raw variant names; they are not guessed into model identifiers.
- Cosmetic/storage variants can share a score only if the matching source entries agree. Conflicts within the French source produce a null score with source evidence, never a majority vote.
- `france_repairability` contains `status` (`matched`, `conflicting`, `not_found`), `score`, and the original source product names, URLs, scores and calculation dates. The scalar `france_repairability_score` remains available for existing consumers.
- Fetches verify the advertised product count and unique product URLs across every page. Timeouts are retried; missing pages, changed markup and invalid scores stop the build before the French output is replaced.
- Intentionally conservative: a source listing without 5G cannot establish a score for a 5G device. Missing matches do not mean the device is unrepairable. Additional aliases require model-specific evidence and regression tests.
- Coordinate rollout with the `gh-pages` frontend containing `tests/france.cjs`; the daily publication workflow requires that check. Keep the Beta label until outstanding source conflicts and model aliases have been reviewed.

## EU repairability pilot

The daily collector adds `eprel_repairability` to devices matched against the
reviewed smartphone records in `data/eprel_smartphones.json`. Each record pairs
a manufacturer's EU product information sheet with the EPREL registration from
the label's QR code. The source review date is carried into the published data.
The collector reads the reviewed file locally. It does not depend on live EPREL
access. Article 17 of [Implementing Regulation (EU) 2024/994](https://eur-lex.europa.eu/eli/reg_impl/2024/994/oj)
provides for API access to public values, labels and product information sheets
subject to the EPREL terms of use. Verify the supported endpoint, access
requirements and limits before replacing the reviewed file with API data.

Matches require the manufacturer and exact model identifier. Uppercase and
surrounding whitespace are normalized, while model suffixes are significant.
The importer checks the published class against the official index thresholds.
Devices with agreeing registrations expose the EU class and index out of five.
Differing variant values and registrations claimed by multiple devices appear
only as source evidence. The import report tracks the matches, registrations
without a device match, and any loss of previously published matches.

To add a registration, verify that the QR code resolves to the smartphone
entry and copy the model number, class and index from the product information
sheet. Record the manufacturer page and review date. The
[European Commission product page](https://energy-efficient-products.ec.europa.eu/product-list/smartphones-and-tablets_en)
describes the label and links to the applicable rules.

## API authentication

The current [official API documentation](https://www.ifixit.com/api-docs)
announces the end of anonymous API access on **January 1, 2027**, with test
brownouts during December 2026. Anonymous reads still work during the transition.

Sign in to iFixit and create a personal API key at
[User → API keys](https://www.ifixit.com/User/api_keys). Copy it once and store it
as the repository Actions secret **IFIXIT_TOKEN** (Settings → Secrets and variables
→ Actions). The daily workflow passes this secret only to the Python collector;
it is never placed in the public JSON or browser assets. Use a read-only key for
this collector and monitor its expiry (keys last at most one year).

Locally, supply `IFIXIT_TOKEN` through your environment. Proxy settings are ignored
by default; set `IFIXIT_USE_PROXY=true` to opt in. A custom CA bundle can be supplied
via `IFIXIT_CA_BUNDLE`; TLS verification stays enabled, including with a proxy.
An authorization preflight runs before any output is written, and API 401/403
responses always fail rather than being parsed as device data.

API compatibility checked against the official OpenAPI download on 2026-11-09:
the collector's `/guides` pagination/filter and category wiki endpoints remain
covered. Rubric and repairability HTML pages are separate from the JSON API and
remain protected by the existing parser regression checks. The site embeds its
own Python client; updating the separate SDK alone does not update this collector.

Import quality monitoring:
- Generation uses temporary candidate files and compares them against the current output files before replacement. Parser failures or a rejected comparison retain the previous source, device, and rubric outputs.
- Exact source titles retain repeated spaces and special characters when encoded as API URLs. Search-style normalization must not change a device's identity.
- A confirmed device HTTP 404 is recorded in `source_removals` and removes the unavailable device from publication with a warning. Device/variant authentication errors, server failures, rate limits and malformed data still block publication. A variant-endpoint 404 must not be mistaken for deletion of the device.
- Successful device reads store `wikiid`, `wiki_namespace`, and explicit redirect evidence. Renames are compared by a persisted wiki ID or a verified redirect from a previously published name. A unique, complete model-number set with matching brand and reference URLs can establish a rename when an old name disappears; overlapping or ambiguous model sets and name similarity alone are insufficient. The report records the matching method. Redirect loops and conflicting identities are rejected.
- A redirect to the `WIKI` namespace does not provide category variants. The report identifies this case, and previously published variants are never copied into the new snapshot to conceal missing source evidence. Verified changes from successful variant responses, and explicit moves into `WIKI`, are reported as warnings rather than permanently blocking the daily job. Unexplained variant losses remain guarded.
- An unexplained loss of at least 10% of previously published source URLs, devices, French scores, iFixit scores, model identifications, or named regional variants blocks the import. Confirmed device deletions and verified source variant changes are excluded from the blocking threshold but remain visible in losses and warnings. Added records cannot hide lost records. Smaller losses are recorded as warnings.
- A manufacturer with at least three French scores losing half or more of them also blocks the import, even if its global share is small. A device with at least three named regional variants losing half or more of them is protected in the same way.
- `--quality-report PATH` writes counts, exact lost identities, errors and warnings as JSON. The daily workflow adds a GitHub Actions summary and retains the report as an artifact for 30 days, including failed runs.
- Unexplained large losses require source review before deliberately changing a baseline; confirmed device deletions remain automatic, visible warnings.

## Explorer and French methodology publication

`gh-pages` contains the redesigned English explorer. The daily import now also
passes `--french-method-output gh-pages/french-method.json` and
`--images-output gh-pages/images.json`. Device image metadata is read from the
already fetched iFixit wiki response; no second device traversal or public API
key is needed. New small public thumbnails are cached in `assets/devices/`.
An old thumbnail is reused only for the same image ID, so a device cannot silently
keep the previous image when its source changes.

French criteria are refreshed from the smartphone calculation grid linked by
`https://www.indicereparabilite.fr/grilles-de-calcul/`. The importer reads XML
inside the published XLSM/XLSX file; it never executes macros. It discovers the
current link, reads criterion/subcriterion labels, numeric coefficients and the
final score divisor, and checks that they still describe a scale out of ten.
Changes to the worksheet rules and declared workbook edition are archived in
`grid_revisions`. English summaries are paired with the original source wording;
new or changed wording is not silently assigned an old translation.

The source workbook is currently V2.0. This is distinct from the legal smartphone
criteria enacted by the order of 29 December 2020 and from the ministry's V3.0
guidance document. No workbook edition is guessed for a device from its date.
The 2025 transition to the EU energy label is documented separately from the
legacy French index out of ten. Unknown source layouts or invalid coefficients
block the import and preserve the previous published files. The quality-report
artifact records the grid version, hash and source.

`data/french_source_verifications.json` retains individually reviewed source
discrepancies. For the iPhone 12 64GB RED, the catalogue field reports 4.8 while
the attached calculation sheet reports 59.6/100, rounded to 6.0/10. The daily job
rechecks the attachment and its reviewed content hash before reusing that result.
A changed or detached sheet is marked for review and cannot yield a matched
scalar score. Both catalogue and sheet values remain in the source evidence.
Conflicting sources and unresolved configurations are never reduced to a minimum
or average to manufacture an official device score.

The repository publishes directly from the `gh-pages` branch. After a validated
daily update, the workflow explicitly requests its configured Pages branch build
with the Pages API: pushes made with `GITHUB_TOKEN` do not trigger another build
on their own. This preserves the existing gh-pages-only deployment policy.

The frontend displays the last dataset change from `data-status.json`. The daily
workflow commits and requests a Pages build when published data or assets change.
Each check is recorded in the GitHub Actions run summary, including checks that
find no changes. Frontend npm updates are built and tested in their PR. The asset
workflow on `gh-pages` rebuilds and commits the local fonts, icons and CSS after
merge, then explicitly requests the configured Pages branch build.

## Preparing automated EPREL data

Use the [EPREL request page](https://eprel.ec.europa.eu/screen/requestpublicapikey)
for an official key. Store it as `EPREL_API_KEY` in GitHub Actions secrets or
in a local environment for the collector. The manual **Check EPREL API access**
workflow makes one detail request by default. It records the outcome without
logging the key or storing responses. A successful detail check alone does not
prove the key can list models because that record is also publicly retrievable.

Once the official documentation confirms the catalog contract for this key,
enable the workflow's optional catalog probe. It reads only one result. Check
the documented header, search path, supported page parameters, response shape,
product-type enums, request limits, and how removed or blocked registrations
appear. The provisional catalog adapter expects `X-Api-Key`, `_page`, `_limit`,
and a response with total `size` and flat `hits`. The detail fields were checked
against EPREL registration 2402623. A keyed catalog test is still required.

With those checks complete, generate a feed against the current published
device JSON. Use the documented limits and choose a refresh interval shorter
than the configured expiry. Supply values for the placeholders below.

```sh
python src/eprel_api.py build \
  --devices /path/to/devices_with_scores.json \
  --output /path/outside/git/eprel-live.json \
  --page-size PAGE_SIZE --max-pages PAGE_CAP --page-delay SECONDS --ttl-hours HOURS
```

The build validates the complete catalog before replacing the output. It skips
tablets, blocked and unavailable records, and entries without a declared rating.
The output contains matched or ambiguous model evidence and the source credit.
Contact information and raw responses are excluded. Each successful run replaces
the snapshot, so registrations that disappear from the catalog disappear from
the feed. A failed import keeps the previous file available up to its expiry.

Publish a successful candidate by replacing a single JSON object on an HTTPS
host you control. Configure CORS for the GitHub Pages origin and use a short
cache lifetime or revalidation. Avoid permanent public versions, Git commits,
and CI artifacts for the API feed so corrections and removals can take effect.
Keep the API key and storage write access on the collector side. The Pages
frontend accepts the public read URL via the `eprel-snapshot-url` meta tag. A
nonempty URL activates the new feed. Once its data has been verified, schedule
the collector and host update at the approved cadence. Review model matches
and verify the disappearance of a removed entry before enabling the live URL.
