"""Build data/report_card.csv from the seasonal grading workbooks.

Put the workbooks in source/ (one per season, named like
"Spring_2025_all_data_for_grading.xlsx"), then run:

    pip install openpyxl
    python scripts/build_report_card.py

It reads the "Grade Data" sheet for grades and the field data sheets for GPS
coordinates. Anything it can't resolve is listed in data/build_issues.txt.

The source workbooks hold volunteer names and phone numbers. Keep source/ out
of any public repo (it is in .gitignore).
"""

import csv
import re
import sys
from collections import defaultdict
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "source"
OUT = ROOT / "data" / "report_card.csv"
ISSUES = ROOT / "data" / "build_issues.txt"

# Site codes that mean the same site. Left: code as written. Right: code used.
ALIASES = {
    "tucgooa": "TucGoo",
    "lynlyn": "LynLya",
    "draknou": "DraknoU",
    "draknod": "DraknoD",
    "emiten2l": "EmiTen2L",
    "emiten2u": "EmiTen2U",
}

# Display names. Built from River Name + Location in the field sheets, with
# landholder names left out. Edit freely.
SITE_NAMES = {
    "BomRos": "Boomerang Creek, Rosebank",
    "BraCha": "Branch Creek, The Channon",
    "DraknoD": "Knockrow drain, downstream",
    "DraknoU": "Knockrow drain, upstream",
    "EdeRegLow": "Eden Creek, Stratheden",
    "EdeUnrLow": "Eden Creek, lower",
    "EdeUnrUpp": "Eden Creek, upper",
    "EmgTin": "Emigrant Creek, Tintenbar",
    "EmiNew": "Emigrant Creek, Newrybar",
    "EmiTen2L": "Emigrant Creek, Tintenbar 2 lower",
    "EmiTen2U": "Emigrant Creek, Tintenbar 2 upper",
    "GraCouUpper": "Gradys Creek, Upper Main Creek Rd",
    "GraKar": "Gradys Creek, Cougal",
    "GraRip": "Gradys Creek, Ripples",
    "HorSta": "Horsestation Creek",
    "IrnRegLow": "Iron Pot Creek, Wyneden",
    "IrnRegUpp": "Iron Pot Creek, Toonumbar",
    "LeyHan": "Leycester Creek, Barkers Vale",
    "LeyLar": "Leycester Creek (LeyLar)",
    "LynLya": "Lynches Creek",
    "LynUnrLow": "Lynches Creek, lower",
    "LynUnrUpp": "Lynches Creek, upper",
    "MagAls": "Maguires Creek, Alstonville",
    "MarBri": "Marom Creek, bridge",
    "MarGra": "Marom Creek, Grahams Rd",
    "RicKyo": "Richmond River, Kyogle weir",
    "RicRos": "Richmond River, Roseberry",
    "RicUnrLow": "Richmond River, Wiangaree",
    "RicUnrUpp": "Richmond River, Old Grevillia",
    "RocWha": "Rocky Creek",
    "RosRosLow": "Roseberry Creek, lower",
    "RosRosUpp": "Roseberry Creek, upper",
    "ShaLee": "Shannon Brook, Leeville",
    "SkiBro": "Skinners Creek, Broklet",
    "TerTer": "Terania Creek",
    "TibGoo": "Tibirian Creek, Goonengerry",
    "TucGoo": "Tucki Tucki Creek, Goonellabah",
    "TunTun": "Tuntable Creek",
    "UppCoo": "Coopers Creek",
    "UppWill": "Upper Wilsons Creek",
    "WebBlu": "Websters Creek, Blue Knob",
    "WebSto": "Websters Creek, Stony Chute",
    "WilBoa": "Wilsons River, Boat Harbour",
    "WilHuo": "Wilsons River (WilHuo)",
    "WilMon": "Wilsons River, Monaltrie",
}

# Subcatchment names as printed on the report card.
SUBCATCHMENT_NAMES = {
    "Iron Pot": "Iron Pot Creek",
}

# Coordinate corrections (lat, lon). Field sheets have 153.x for these;
# confirmed as 152.x.
COORD_FIXES = {
    "RosRosLow": (-28.469252, 152.887254),
    "RosRosUpp": (-28.468700, 152.796300),
}

# Catchment area bounds, used to catch bad coordinates.
LAT_RANGE = (-29.4, -28.1)
LON_RANGE = (152.5, 153.7)

GRADE_POINTS = {"A": 5, "B": 4, "C": 3, "D": 2, "E": 1}
POINTS_GRADE = {v: k for k, v in GRADE_POINTS.items()}

issues = []
mismatches = defaultdict(list)


def note(msg):
    issues.append(msg)


def canon(code):
    code = str(code).strip()
    return ALIASES.get(code.lower(), code)


def num(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    return None


def letter(v):
    """'c', 'C', ' C ' -> 'C'. Anything else (#DIV/0!, '-', 'D-', None) -> None."""
    if not isinstance(v, str):
        return None
    s = v.strip().upper()
    return s if s in GRADE_POINTS else None


def season_of(path):
    m = re.search(r"(spring|autumn|summer|winter)[ _]*(\d{4})", path.name, re.I)
    if not m:
        return None
    return f"{m.group(1).capitalize()} {m.group(2)}"


def header_index(header, *names, nth=0):
    """Index of the nth column whose header matches one of names (case-insensitive)."""
    wanted = [n.lower() for n in names]
    hits = [i for i, h in enumerate(header) if isinstance(h, str) and h.strip().lower() in wanted]
    return hits[nth] if len(hits) > nth else None


def read_coords(wb, coords):
    for ws in wb.worksheets:
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            continue
        h = rows[0]
        s = header_index(h, "Sample Name/number")
        la = next((i for i, c in enumerate(h) if isinstance(c, str) and "gps lat" in c.lower()), None)
        if s is None or la is None:
            continue
        for r in rows[1:]:
            if len(r) <= la + 1 or not r[s]:
                continue
            lat, lon = num(r[la]), num(r[la + 1])
            if lat and lon:
                coords[canon(r[s])].add((round(lat, 6), round(lon, 6)))


def read_grades(wb, season):
    ws = next((w for w in wb.worksheets if "grade data" in w.title.lower()), None)
    if ws is None:
        note(f"{season}: no 'Grade Data' sheet")
        return []
    rows = list(ws.iter_rows(values_only=True))
    h = rows[0]
    col = {
        "site": header_index(h, "Sample Name/number"),
        "subcatchment": header_index(h, "Catchmnet for card", "Catchment for card"),
        "lat": header_index(h, "Lat"),
        "lon": header_index(h, "Long"),
        "rip_raw": header_index(h, "Riparian Rapid Assessment Score (avearge)"),
        "rip_grade": header_index(h, "Riparian Grade"),
        "wq_grade": header_index(h, "Water Quality grade"),
        "mac_raw": header_index(
            h, "Combined Macroinvertebrae Score", "Combined Macroinvertebrae Score (Ave)"
        ),
        "mac_grade": header_index(
            h, "Macroinvertebrate aScore grade", "Macroinvertebrate Score grade"
        ),
        "rip_pts": header_index(h, "Riparian"),
        "wq_pts": header_index(h, "Water quality"),
        "mac_pts": header_index(h, "Macroinvertebrates"),
        "overall": header_index(h, "Caculated score", "Calculated score"),
    }
    missing = [k for k, v in col.items() if v is None and k not in ("lat", "lon")]
    if missing:
        note(f"{season}: columns not found: {', '.join(missing)}")

    out, seen = [], set()
    for r in rows[1:]:
        raw_code = r[col["site"]]
        if not isinstance(raw_code, str) or not raw_code.strip():
            continue
        if raw_code.strip().lower().startswith("catchment"):
            break  # summary rows below this
        code = canon(raw_code)
        # Autumn 2025 lists "Draknou" twice; the second is the downstream site.
        if code in seen and code == "DraknoU":
            note(f"{season}: second 'Draknou' row read as DraknoD")
            code = "DraknoD"
        if code in seen:
            note(f"{season}: {code} appears twice, second row skipped")
            continue
        seen.add(code)

        get = lambda k: r[col[k]] if col[k] is not None and col[k] < len(r) else None
        rec = {
            "site_id": code,
            "subcatchment": SUBCATCHMENT_NAMES.get(
                (get("subcatchment") or "").strip(), (get("subcatchment") or "").strip()
            ),
            "lat": num(get("lat")),
            "lon": num(get("lon")),
            "indicators": [],
        }

        for name, gk, pk, rk, unit in (
            ("Macroinvertebrates", "mac_grade", "mac_pts", "mac_raw", "SIGNAL score"),
            ("Water quality", "wq_grade", "wq_pts", None, ""),
            ("Riparian", "rip_grade", "rip_pts", "rip_raw", "rapid assessment /10"),
        ):
            g = letter(get(gk))
            raw = num(get(rk)) if rk else None
            if raw == 0:
                raw = None
            if not g:
                continue
            pts = num(get(pk))
            if pts is not None and int(pts) != GRADE_POINTS[g]:
                mismatches[(season, name)].append(f"{code} ({g} vs {pts:g})")
            rec["indicators"].append((name, GRADE_POINTS[g], g, raw, unit))

        overall = num(get("overall"))
        graded = len(rec["indicators"])
        if overall and overall > 0 and graded < 3:
            note(f"{season}: {code} has {graded} of 3 indicators graded; no Overall grade given")
        elif overall and overall > 0:
            g = POINTS_GRADE[max(1, min(5, int(overall)))]
            rec["indicators"].insert(0, ("Overall", round(overall, 2), g, round(overall, 2), "mean of 3 indicators, 1–5"))

        if rec["indicators"]:
            out.append(rec)
    return out


def main():
    files = sorted(SRC.glob("*.xlsx"))
    if not files:
        print(f"No .xlsx files in {SRC}", file=sys.stderr)
        return 1

    coords = defaultdict(set)
    records = []
    for f in files:
        season = season_of(f)
        if not season:
            note(f"{f.name}: can't tell the season from the file name, skipped")
            continue
        wb = openpyxl.load_workbook(f, read_only=True, data_only=True)
        read_coords(wb, coords)
        recs = read_grades(wb, season)
        for rec in recs:
            rec["season"] = season
        records += recs
        print(f"{season}: {len(recs)} sites")

    # Coordinates: field sheets first, then the Grade Data Lat/Long, then fixes.
    site_coord = {}
    for rec in records:
        c = coords.get(rec["site_id"])
        if c:
            if len(c) > 1:
                note(f"{rec['site_id']}: more than one GPS position in field sheets {sorted(c)}; used the first")
            site_coord.setdefault(rec["site_id"], sorted(c)[0])
        elif rec["lat"] and rec["lon"]:
            site_coord.setdefault(rec["site_id"], (rec["lat"], rec["lon"]))
    site_coord.update(COORD_FIXES)

    for code in sorted({r["site_id"] for r in records}):
        lat, lon = site_coord.get(code, (None, None))
        if lat is None:
            note(f"{code}: no coordinates; not shown on the map")
        elif not (LAT_RANGE[0] <= lat <= LAT_RANGE[1] and LON_RANGE[0] <= lon <= LON_RANGE[1]):
            note(f"{code}: coordinates {lat}, {lon} are outside the catchment; not shown on the map")
            site_coord[code] = (None, None)
        if code not in SITE_NAMES:
            note(f"{code}: no display name in SITE_NAMES; showing the code")

    # Site numbers within each subcatchment, in order of first appearance
    # (earliest season first, then sheet order). Numbers stay fixed across seasons.
    order = {"summer": 0, "autumn": 1, "winter": 2, "spring": 3}
    def season_sort(season):
        name, year = season.split()
        return (int(year), order[name.lower()])
    site_no, counters, site_sub = {}, defaultdict(int), {}
    for rec in sorted(records, key=lambda r: season_sort(r["season"])):
        site_sub.setdefault(rec["site_id"], rec["subcatchment"])
    for rec in sorted(records, key=lambda r: season_sort(r["season"])):
        code = rec["site_id"]
        if code not in site_no:
            counters[site_sub[code]] += 1
            site_no[code] = counters[site_sub[code]]

    OUT.parent.mkdir(parents=True, exist_ok=True)
    n = 0
    with OUT.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["site_id", "site_no", "site_name", "subcatchment", "lat", "lon", "gauge_id",
                    "season", "indicator", "score", "grade", "raw_score", "raw_unit", "is_sample"])
        for rec in records:
            lat, lon = site_coord.get(rec["site_id"], (None, None))
            for name, score, grade, raw, unit in rec["indicators"]:
                w.writerow([
                    rec["site_id"], site_no[rec["site_id"]],
                    SITE_NAMES.get(rec["site_id"], rec["site_id"]),
                    site_sub[rec["site_id"]], "" if lat is None else lat, "" if lon is None else lon, "",
                    rec["season"], name, score, grade,
                    "" if raw is None else round(raw, 2), unit if raw is not None else "", "",
                ])
                n += 1

    for (season, name), items in mismatches.items():
        note(f"{season}: {name} grade and points column disagree at {len(items)} sites "
             f"(grade vs points): {', '.join(items)}. Used the grade. The sheet's Overall "
             f"score was worked out from the points.")

    ISSUES.write_text("\n".join(issues) + "\n" if issues else "No issues.\n", encoding="utf-8")
    print(f"Wrote {n} rows to {OUT.relative_to(ROOT)}")
    print(f"{len(issues)} issues listed in {ISSUES.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
