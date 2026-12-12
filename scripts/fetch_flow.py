"""Fetch daily river flow from the WaterNSW real-time data service and write data/flow.json.

Run:  python scripts/fetch_flow.py
Runs daily in GitHub Actions (.github/workflows/update-flow.yml).

WaterNSW serves data through a Hydstra web service. The browser can't call it
directly (no CORS), so this script fetches it and saves a static file the
dashboard reads.

Add or remove gauges in GAUGES. Find gauge numbers on the WaterNSW real-time
data site (realtimedata.waternsw.com.au) under Rivers and Streams.
"""

import json
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

GAUGES = [
    # id, name, lat, lon
    ("203004", "Richmond River at Casino", -28.866, 153.048),
    ("203005", "Richmond River at Wiangaree", -28.505, 152.968),
]

# Hydstra variables: 100 = water level (m), 141 = discharge (ML/day)
VARFROM = "100.00"
VARTO = "141.00"
VARIABLE_NAME = "Discharge"
UNIT = "ML/day"

DAYS_BACK = 3 * 365
ENDPOINT = "https://realtimedata.waternsw.com.au/cgi/webservice.exe"
OUT = Path(__file__).resolve().parent.parent / "data" / "flow.json"


def fetch_gauge(site_id: str, start: datetime, end: datetime) -> list:
    query = {
        "function": "get_ts_traces",
        "version": "2",
        "params": {
            "site_list": site_id,
            "datasource": "A",
            "varfrom": VARFROM,
            "varto": VARTO,
            "start_time": start.strftime("%Y%m%d000000"),
            "end_time": end.strftime("%Y%m%d000000"),
            "data_type": "mean",
            "interval": "day",
            "multiplier": "1",
        },
    }
    url = ENDPOINT + "?" + urllib.parse.quote(json.dumps(query, separators=(",", ":")))
    req = urllib.request.Request(url, headers={"User-Agent": "richmond-riverkeeper-dashboard"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    if payload.get("error_num", 0) not in (0, None):
        raise RuntimeError(payload.get("error_msg", "WaterNSW returned an error"))

    traces = payload.get("_return", {}).get("traces", [])
    series = []
    for trace in traces:
        for point in trace.get("trace", []):
            t = str(point.get("t"))  # e.g. 20240131000000
            try:
                v = float(point.get("v"))
            except (TypeError, ValueError):
                continue
            iso = f"{t[0:4]}-{t[4:6]}-{t[6:8]}T00:00:00"
            series.append([iso, round(v, 2)])
    return series


def main() -> int:
    end = datetime.now(timezone.utc) + timedelta(days=1)
    start = end - timedelta(days=DAYS_BACK)

    # Keep old data for a gauge if this run fails for it.
    old = {}
    if OUT.exists():
        try:
            old = {str(g["id"]): g for g in json.loads(OUT.read_text()).get("gauges", [])}
        except (json.JSONDecodeError, KeyError):
            old = {}

    gauges, failures = [], 0
    for site_id, name, lat, lon in GAUGES:
        try:
            series = fetch_gauge(site_id, start, end)
            print(f"{site_id} {name}: {len(series)} days")
        except Exception as exc:  # noqa: BLE001
            failures += 1
            print(f"{site_id} {name}: FAILED ({exc})", file=sys.stderr)
            series = old.get(site_id, {}).get("series", [])
        gauges.append({
            "id": site_id, "name": name, "lat": lat, "lon": lon,
            "variable": VARIABLE_NAME, "unit": UNIT, "series": series,
        })

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "source": "WaterNSW real-time data",
        "gauges": gauges,
    }, separators=(",", ":")))
    print(f"Wrote {OUT}")
    return 1 if failures == len(GAUGES) else 0


if __name__ == "__main__":
    sys.exit(main())
