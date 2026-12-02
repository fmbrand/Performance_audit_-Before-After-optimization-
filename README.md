# Performance audit (Before / After optimization)

One command crawls the whole website, runs Lighthouse on every page it finds, times every API in a Postman collection, and writes an Excel file with these sheets:
**Before Optimization**, **After Optimization** and **Comparison Result**.

You need Node.js and Google Chrome installed.

## Step-by-step manual run

**Step 1: Open a terminal in this folder.**
In VS Code, choose **Terminal → New Terminal**. Every command must run from inside the `Performance testing` folder.

**Step 2: Install the dependencies (first time only).**
```
npm install
```

**Step 3: Export your API collection from Postman.**
- In Postman, open the collection and choose **⋯ → Export → Collection v2.1**. Save it in this folder, for example as `my_api.json`.
- If the collection uses `{{baseUrl}}`, `{{token}}` or other variables from a Postman environment, export that too: **Environments → ⋯ → Export**. Save it as, for example, `env.json`.
- If the file is somewhere else, use its full path, for example `--collection "C:\Users\you\Downloads\my_api.json"`.

**Step 4: Run BEFORE the developer optimizes.**
Replace the URL and file names with your real ones. `https://site.com` is only a placeholder.
```
node perf.mjs --phase before --url https://yourproject.com --collection my_api.json --env env.json
```
After this run, `report.xlsx` has the **Before** sheet filled. The After and Comparison sheets are still empty.

**Step 5: The developer applies the optimization.**

**Step 6: Run AFTER the optimization.**
Run the same command again with `after`. Keep every other option the same.
```
node perf.mjs --phase after --url https://yourproject.com --collection my_api.json --env env.json
```

**Step 7: Open the report.**
Open `reports\yourproject.com\report.xlsx`. All three sheets are now filled: **Before**, **After** and **Comparison**.

### Rules
- Use the **same URL and the same options** for the before and after runs. Otherwise pages and APIs won't match in the Comparison sheet.
- **Close `report.xlsx` in Excel before a run.** If the file is open, Windows locks it and the save fails.
- If you run a phase again, only that phase's sheet is replaced. The other sheet is kept.
- If `{{variables}}` are not resolved because `--env` or `--var` is missing, those APIs show `ERROR` in the Notes column.
- A website run takes about 10–20 s per page. 50 pages is roughly 10–15 minutes, so keep the terminal open.

### Common variations
| You want | Add or change |
|---|---|
| Only the website, no APIs | Leave out `--collection` and `--env` |
| Only the APIs | Leave out `--url` |
| More pages (default is 50) | `--max-pages 200` |
| A token that isn't in the env file | `--var token=YOUR_TOKEN` |
| Mobile scores | `--mobile` |
| Specific pages only | Put the URLs in `urls.txt`, one per line, and use `--urls urls.txt` instead of `--url` |
| Fewer calls per API (default 30) | `--api-runs 10` |

| Option | Default | Meaning |
|---|---|---|
| `--url` | | Base URL. The tool crawls every same-site link, including links that JavaScript renders. |
| `--urls file.txt` | | Tests only these URLs, one per line, and does not crawl. |
| `--max-pages` | 50 | Maximum number of pages to crawl. |
| `--collection` | | Postman collection v2.x (export it from Postman). |
| `--env` | | Postman environment file, used for `{{variables}}`. |
| `--var key=value` | | Overrides a variable. You can repeat it, for example `--var token=abc`. |
| `--api-runs` | 30 | How many times each API is called. Avg, P90, P95 and P99 come from these calls. |
| `--mobile` | off | Runs Lighthouse with mobile emulation instead of desktop. |
| `--project` | host name | Name of the report folder. |

You can use the website part only (`--url`), the API part only (`--collection`), or both.

## What each column means
- **Lighthouse report**: Performance, Accessibility, Best Practices and SEO scores (0–100).
- **Page Load Time**: the real browser `load` event time, without throttling.
- **Page Size**: the total size of everything the page downloaded (KB).
- **Requests, FCP, LCP, TBT, CLS**: extra metrics that help explain the scores.
- **API Avg, P90, P95, P99, Min and Max**: in ms, including the full response body download. Success % counts 2xx responses.
- **Comparison**: each cell shows After − Before. Green means improved and red means regressed. Hover over a cell to see the raw values and the % change. Pages are matched by path and APIs by request name, so you can compare staging with production.

## Notes
- Lighthouse runs one page at a time so the numbers stay accurate. Expect about 10–20 s per page.
- POST, PUT and DELETE requests in the collection really run `--api-runs` times. Use a test environment.
- The crawler cannot log in, so pages behind a login are not crawled. List them with `--urls`, or test their APIs through the collection.
- Bearer auth from the collection is applied automatically. Add any other auth type as a header in the collection.

Self-test: `npm test`
