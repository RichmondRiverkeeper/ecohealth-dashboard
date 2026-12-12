# Richmond River — Ecological Health Grades (interactive)

An interactive version of the Richmond Riverkeeper Eco-health Report Card. It is a static site with three tabs:

- **Report card**: laid out like the printed card. It has the grading system, the indicator icons and a callout card for each catchment with its grade badge. Each callout lists its sites with Riparian, Macroinvertebrate and Water quality grades. Sites are numbered and coloured by grade on the map. Pick a season or press Play to step through them. Hover a catchment card to pick out its sites on the map. Tap a site for its grades over time and the nearest flow record.
- **Flow**: daily discharge from WaterNSW gauges.
- **About the indicators**: grade bands for each indicator.

There's no server or build step. It's HTML, CSS and JS, with Leaflet, Chart.js and PapaParse loaded from a CDN.

## Files

```
index.html                       page layout
style.css                        styles
app.js                           all logic (CONFIG at top)
data/report_card.csv             report card results (built by the script)
data/build_issues.txt            problems the script found
scripts/build_report_card.py     builds report_card.csv from source/*.xlsx
source/                          grading workbooks (not committed)
data/catchment_grades.csv        overall grade per season
data/flow.json                   written by the flow script
scripts/fetch_flow.py            pulls WaterNSW flow data
.github/workflows/update-flow.yml  runs the script daily
```

## 1. Report card data

`data/report_card.csv` is built from the seasonal grading workbooks by `scripts/build_report_card.py`.

Each new season:

1. Put the new workbook in `source/`. The file name must include the season and year, e.g. `Autumn_2026_all_data_for_grading.xlsx`.
2. Run:
   ```
   pip install openpyxl
   python scripts/build_report_card.py
   ```
3. Read `data/build_issues.txt` and fix anything listed in the workbook or the script.
4. Add the catchment grades to `data/catchment_grades.csv` (see below).
5. Push to GitHub.

What the script does:

- Reads the "Grade Data" sheet. It finds columns by header name, so it copes with columns moving between seasons.
- Takes the Macroinvertebrate, Water quality and Riparian grades as letters A–E (upper-cases them, drops `#DIV/0!` and blanks).
- Gives an Overall grade only when all three indicators are graded. The Overall score is the sheet's "Caculated score" (1–5), and the grade is its whole number: 5 = A, 4 = B, 3 = C, 2 = D, 1 = E.
- Takes coordinates from the GPS columns in the field sheets. Fixes for bad coordinates go in `COORD_FIXES`.
- Merges site codes that mean the same site (`ALIASES`), e.g. TucGooA → TucGoo, LynLyn → LynLya.
- Uses the display names in `SITE_NAMES`. Add a line there for each new site.

**Privacy:** the workbooks hold volunteer names and phone numbers. `source/` is in `.gitignore` so they don't go to GitHub. Keep it that way if the repo is public. Only `data/report_card.csv` is published, and it has no personal details.

### Catchment grades

`data/catchment_grades.csv` has one row per season and catchment:

```
season,catchment,grade,note
Autumn 2024,Upper Richmond River,C,Published report card
Autumn 2024,Overall,C-,Published report card
```

Use `Overall` for the whole-catchment grade. The note shows under the card. If a catchment has no row for a season, the dashboard works out a grade from the mean of its site scores and says so in the note. The small letter in each badge is the previous season's grade.

Spring 2023 and Autumn 2024 come from the published card. The later seasons come from the grading sheets and need checking.

Catchment names must match the `subcatchment` names in `report_card.csv`. Card order and which side of the map each card sits are set in `CONFIG.catchments` in `app.js`.

### Site numbers

Each site has a fixed number within its catchment, in the order it was first sampled. The numbers stay the same across seasons, so a site keeps its number on the map.

### Catchment boundaries (optional)

The printed card shows catchment boundaries. To add them, save a GeoJSON file as `data/subcatchments.geojson` and the map draws it as black outlines. You can get boundaries from NSW SEED and convert them to GeoJSON at mapshaper.org, so you don't need QGIS.

## 2. Flow data

`scripts/fetch_flow.py` calls the WaterNSW real-time data service (Hydstra `get_ts_traces`) for daily mean discharge and writes `data/flow.json`. Browsers can't call WaterNSW directly, so the script runs on a schedule instead.

- Gauges are listed in `GAUGES` at the top of the script. It starts with 203004 (Richmond River at Casino) and 203005 (Richmond River at Wiangaree). Add more from the WaterNSW real-time site, e.g. the Wilsons River gauge for Lismore sites.
- Check the gauge coordinates against WaterNSW. The ones in the script are approximate.
- The script couldn't be tested against WaterNSW from where it was written. Run it once by hand (`python scripts/fetch_flow.py`) and check the output. If WaterNSW has changed its service, the request in `fetch_gauge()` is the part to fix.
- If a gauge fails, the script keeps its previous data.

## 3. Run it locally

```
python -m http.server 8000
```
Open http://localhost:8000. Opening `index.html` straight from disk won't work, because browsers block file reads.

## 4. Put it online (Netlify + GitHub)

1. Create a GitHub repo and push this folder.
2. In Netlify: Add new site → Import from GitHub → pick the repo. No build command, publish directory `/`.
3. In GitHub → Actions, run "Update flow data" once by hand. After that it runs daily at about 6:17am Sydney time, and each commit redeploys the site.
4. Link or embed it from richmondriver.org.au/report-card:
   ```html
   <iframe src="https://YOUR-SITE.netlify.app" width="100%" height="900" style="border:0"></iframe>
   ```

## Changing things

- Map centre, zoom, grade colours and Play speed: `CONFIG` at the top of `app.js`.
- Grade colours: `CONFIG.gradeColours` (by letter).
- Indicator text: the About tab in `index.html`.
