"""Private venue locations and user-triggered, cached place lookup."""

from __future__ import annotations

import hashlib
import json
import math
import os
import threading
import time
from urllib.parse import urlsplit

import httpx
from pydantic import BaseModel, Field, field_validator

from .clock import now
from .venue_summary import summarize_venues

SEARCH_CACHE_SECONDS = 7 * 24 * 60 * 60
SEARCH_CACHE_LIMIT = 512
SEARCH_RESULT_LIMIT = 6
DEFAULT_GEOCODER_URL = "https://photon.komoot.io/api/"
DEFAULT_AMAP_URL = "https://restapi.amap.com/v5/place/text"
SEARCH_USER_AGENT = "mai-journal/1.0 (+https://github.com/Ashitemaru/maimai)"
_search_lock = threading.Lock()
_last_search = 0.0
_WGS84_A = 6378245.0
_WGS84_EE = 0.00669342162296594323
MAP_CHART_FIELDS = (
    "chart_key",
    "title",
    "jacket_url",
    "difficulty",
    "difficulty_name",
    "level",
    "constant",
    "status",
    "type",
)


class VenueLocationInput(BaseModel):
    model_config = {"extra": "forbid", "str_strip_whitespace": True}
    name: str = Field(min_length=1, max_length=200)
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)

    @field_validator("latitude", "longitude", mode="before")
    @classmethod
    def numeric_coordinate(cls, value):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("坐标须为数值")
        return value

    @field_validator("name")
    @classmethod
    def plain_text(cls, value):
        if any(ord(character) < 32 for character in value):
            raise ValueError("地点文字不可包含控制字符")
        return value


LOCATION_TABLE_SQL = """
    CREATE TABLE IF NOT EXISTS venue_locations(
        name TEXT PRIMARY KEY REFERENCES venues(name),
        latitude REAL, longitude REAL, updated_at TEXT NOT NULL,
        CHECK((latitude IS NULL AND longitude IS NULL) OR
              (latitude IS NOT NULL AND longitude IS NOT NULL AND
               latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
    )
"""


def initialize_locations(store):
    with store.db() as conn:
        conn.execute(LOCATION_TABLE_SQL)
        conn.execute(
            "CREATE TABLE IF NOT EXISTS venue_geocoder_cache("
            "cache_key TEXT PRIMARY KEY, result_json TEXT NOT NULL, created_at REAL NOT NULL)"
        )
        conn.execute("DROP TABLE IF EXISTS venue_geocoder_rate_limit")


def location_from_row(row):
    if row is None:
        return None
    return {
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "coordinate_system": "WGS84",
        "updated_at": row["updated_at"],
    }


def save_location(store, value):
    """Save a display name and WGS84 point without changing AP ownership."""
    if not isinstance(value, VenueLocationInput):
        value = VenueLocationInput.model_validate(value)
    stamp = now()
    with store.db() as conn:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            "INSERT INTO venues(name,created_at,last_used_at) VALUES(?,?,?) "
            "ON CONFLICT(name) DO NOTHING",
            (value.name, stamp, ""),
        )
        conn.execute(
            "INSERT INTO venue_locations(name,latitude,longitude,updated_at) VALUES(?,?,?,?) "
            "ON CONFLICT(name) DO UPDATE SET latitude=excluded.latitude,"
            "longitude=excluded.longitude,updated_at=excluded.updated_at",
            (value.name, value.latitude, value.longitude, stamp),
        )
        row = conn.execute("SELECT * FROM venue_locations WHERE name=?", (value.name,)).fetchone()
    return {"name": value.name, "location": location_from_row(row)}


def confirmed_venue_charts(charts, name):
    items = [chart for chart in charts if chart.get("venue") == name and chart.get("is_ap")]
    return sorted(
        items,
        key=lambda chart: (
            -(chart.get("constant") or 0),
            int(chart.get("id") or 0),
            chart.get("difficulty") or 0,
            chart["chart_key"],
        ),
    )


def venue_map(store):
    charts = store.all_charts()
    with store.db() as conn:
        conn.execute("BEGIN")
        names = [row["name"] for row in conn.execute("SELECT name FROM venues")]
        pending = [dict(row) for row in conn.execute("SELECT venue FROM ap_pending")]
        locations = {
            row["name"]: location_from_row(row)
            for row in conn.execute("SELECT * FROM venue_locations")
        }
    result = summarize_venues(charts, names, pending)
    items = []
    for row in result["items"]:
        jackets = []
        for chart in confirmed_venue_charts(charts, row["name"])[:3]:
            jacket = {key: chart.get(key) for key in MAP_CHART_FIELDS}
            jacket["achievement"] = chart.get("provider_achievement")
            jackets.append(jacket)
        items.append(
            {
                "name": row["name"],
                "city": row["city"],
                "total": row["total"],
                "pending_count": row["pending_count"],
                "location": locations.get(row["name"]),
                "jackets": jackets,
            }
        )
    return {"items": items}


def _out_of_china(latitude, longitude):
    return not (0.8293 <= latitude <= 55.8271 and 72.004 <= longitude <= 137.8347)


def _gcj02_delta(latitude, longitude):
    x = longitude - 105.0
    y = latitude - 35.0
    dlat = (
        -100.0
        + 2.0 * x
        + 3.0 * y
        + 0.2 * y * y
        + 0.1 * x * y
        + 0.2 * math.sqrt(abs(x))
        + (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
        + (20.0 * math.sin(y * math.pi) + 40.0 * math.sin(y / 3.0 * math.pi)) * 2.0 / 3.0
        + (160.0 * math.sin(y / 12.0 * math.pi) + 320.0 * math.sin(y * math.pi / 30.0)) * 2.0 / 3.0
    )
    dlng = (
        300.0
        + x
        + 2.0 * y
        + 0.1 * x * x
        + 0.1 * x * y
        + 0.1 * math.sqrt(abs(x))
        + (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
        + (20.0 * math.sin(x * math.pi) + 40.0 * math.sin(x / 3.0 * math.pi)) * 2.0 / 3.0
        + (150.0 * math.sin(x / 12.0 * math.pi) + 300.0 * math.sin(x / 30.0 * math.pi)) * 2.0 / 3.0
    )
    radlat = latitude / 180.0 * math.pi
    magic = math.sin(radlat)
    magic = 1.0 - _WGS84_EE * magic * magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((_WGS84_A * (1.0 - _WGS84_EE)) / (magic * sqrtmagic) * math.pi)
    dlng = (dlng * 180.0) / (_WGS84_A / sqrtmagic * math.cos(radlat) * math.pi)
    return dlat, dlng


def wgs84_to_gcj02(latitude, longitude):
    if _out_of_china(latitude, longitude):
        return latitude, longitude
    dlat, dlng = _gcj02_delta(latitude, longitude)
    return latitude + dlat, longitude + dlng


def gcj02_to_wgs84(latitude, longitude):
    """Iterative inverse of GCJ-02 offset (<1 mm accuracy inside China)."""
    if _out_of_china(latitude, longitude):
        return latitude, longitude
    lat, lng = latitude, longitude
    for _ in range(6):
        est_lat, est_lng = wgs84_to_gcj02(lat, lng)
        lat += latitude - est_lat
        lng += longitude - est_lng
    return lat, lng


class PlaceSearchError(Exception):
    def __init__(self, status, code, message):
        self.status = status
        self.code = code
        self.message = message
        super().__init__(message)


def _valid_http_url(url):
    try:
        parsed = urlsplit(url)
        return bool(parsed.scheme in ("http", "https") and parsed.hostname and not parsed.fragment)
    except ValueError:
        return False


def normalize_search_result(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("features"), list):
        raise ValueError("invalid geocoder response")
    items = []
    for row in payload["features"][:SEARCH_RESULT_LIMIT]:
        if not isinstance(row, dict):
            continue
        geometry = row.get("geometry")
        properties = row.get("properties")
        if not isinstance(geometry, dict) or not isinstance(properties, dict):
            continue
        if geometry.get("type") != "Point":
            continue
        try:
            longitude, latitude = map(float, geometry["coordinates"])
        except (KeyError, ValueError, TypeError):
            continue
        if not (
            math.isfinite(latitude)
            and math.isfinite(longitude)
            and -90 <= latitude <= 90
            and -180 <= longitude <= 180
        ):
            continue
        parts = [
            str(properties.get(key) or "")
            for key in ("country", "state", "city", "district", "street", "housenumber")
        ]
        address = " ".join(dict.fromkeys(part for part in parts if part))[:1000]
        place_name = str(properties.get("name") or address)[:300]
        items.append(
            {
                "place_name": place_name,
                "address": address,
                "latitude": latitude,
                "longitude": longitude,
                "coordinate_system": "WGS84",
            }
        )
    return {
        "items": items,
        "provider": "Photon",
        "attribution": "© OpenStreetMap contributors",
        "attribution_url": "https://www.openstreetmap.org/copyright",
    }


def normalize_amap_result(payload):
    if not isinstance(payload, dict) or str(payload.get("status")) != "1":
        raise ValueError("invalid amap response")
    pois = payload.get("pois")
    if pois is None:
        pois = []
    if not isinstance(pois, list):
        raise ValueError("invalid amap pois")
    items = []
    for row in pois[:SEARCH_RESULT_LIMIT]:
        if not isinstance(row, dict):
            continue
        location = row.get("location")
        if not isinstance(location, str) or "," not in location:
            continue
        try:
            raw_lng, raw_lat = map(float, location.split(",", 1))
        except ValueError:
            continue
        if not (
            math.isfinite(raw_lat)
            and math.isfinite(raw_lng)
            and -90 <= raw_lat <= 90
            and -180 <= raw_lng <= 180
        ):
            continue
        latitude, longitude = gcj02_to_wgs84(raw_lat, raw_lng)
        parts = []
        for key in ("pname", "cityname", "adname", "address"):
            val = row.get(key)
            if isinstance(val, str) and val.strip():
                parts.append(val.strip())
        address = " ".join(dict.fromkeys(parts))[:1000]
        name = row.get("name")
        place_name = (name.strip() if isinstance(name, str) and name.strip() else address)[:300]
        if not place_name:
            continue
        items.append(
            {
                "place_name": place_name,
                "address": address,
                "latitude": round(latitude, 7),
                "longitude": round(longitude, 7),
                "coordinate_system": "WGS84",
            }
        )
    return {
        "items": items,
        "provider": "高德地图",
        "attribution": "© 高德地图",
        "attribution_url": "https://www.amap.com/",
    }


def _fetch_photon(endpoint, search_query):
    response = httpx.get(
        endpoint,
        params={"q": search_query, "limit": SEARCH_RESULT_LIMIT},
        headers={"User-Agent": SEARCH_USER_AGENT, "Accept-Language": "zh-CN,zh,en"},
        timeout=httpx.Timeout(6.0, connect=3.0),
        follow_redirects=False,
    )
    response.raise_for_status()
    if len(response.content) > 512 * 1024:
        raise ValueError("oversized geocoder response")
    return normalize_search_result(response.json())


def _fetch_amap(endpoint, api_key, query, city):
    params = {
        "key": api_key,
        "keywords": query,
        "page_size": SEARCH_RESULT_LIMIT,
        "page_num": 1,
    }
    if city:
        params["region"] = city
    response = httpx.get(
        endpoint,
        params=params,
        headers={"User-Agent": SEARCH_USER_AGENT},
        timeout=httpx.Timeout(6.0, connect=3.0),
        follow_redirects=False,
    )
    response.raise_for_status()
    if len(response.content) > 512 * 1024:
        raise ValueError("oversized amap response")
    return normalize_amap_result(response.json())


def search_places(store, query, city=""):
    """Only called by explicit user search; never an autocomplete or batch job.

    When MAIMAI_AMAP_KEY is set, searches AMap POI v5 first (converting GCJ-02 to
    WGS84) and automatically falls back to Photon when AMap returns no matches
    (e.g. overseas venues). Without MAIMAI_AMAP_KEY, uses MAIMAI_GEOCODER_URL
    (Photon by default; empty disables remote lookup).
    Uncached lookups are limited to one per second; cache hits do not contact providers.
    """
    global _last_search
    amap_key = os.environ.get("MAIMAI_AMAP_KEY", "").strip()
    amap_endpoint = os.environ.get("MAIMAI_AMAP_URL", DEFAULT_AMAP_URL).strip()
    photon_endpoint = os.environ.get("MAIMAI_GEOCODER_URL", DEFAULT_GEOCODER_URL).strip()

    use_amap = bool(amap_key)
    use_photon = bool(photon_endpoint)
    if not use_amap and not use_photon:
        raise PlaceSearchError(503, "search_disabled", "地点搜索暂不可用，请稍后重试。")
    if use_amap and not _valid_http_url(amap_endpoint):
        raise PlaceSearchError(503, "search_unavailable", "地点搜索暂不可用，请稍后重试。")
    if not use_amap and not _valid_http_url(photon_endpoint):
        raise PlaceSearchError(503, "search_unavailable", "地点搜索暂不可用，请稍后重试。")
    photon_valid = use_photon and _valid_http_url(photon_endpoint)

    query = " ".join(query.split())
    city = " ".join(city.split())
    if not query:
        raise PlaceSearchError(422, "empty_query", "请输入地点名称。")
    search_query = f"{city} {query}" if city and city not in query else query
    # Never include the raw API key in the cache key.
    provider_tag = f"amap:{amap_endpoint}" if use_amap else "no-amap"
    cache_key = hashlib.sha256(
        f"{provider_tag}\n{photon_endpoint}\n{city}\n{query}".encode()
    ).hexdigest()
    stamp = time.time()
    with store.db() as conn:
        cached = conn.execute(
            "SELECT result_json FROM venue_geocoder_cache WHERE cache_key=? AND created_at>?",
            (cache_key, stamp - SEARCH_CACHE_SECONDS),
        ).fetchone()
    if cached:
        return json.loads(cached["result_json"])
    with _search_lock:
        if 0 <= stamp - _last_search < 1.0:
            raise PlaceSearchError(429, "search_busy", "搜索过于频繁，请稍后再试。")
        _last_search = stamp

    result = None
    if use_amap:
        try:
            result = _fetch_amap(amap_endpoint, amap_key, query, city)
        except (httpx.HTTPError, ValueError, TypeError):
            result = None
        if (result is None or not result["items"]) and photon_valid:
            try:
                photon_result = _fetch_photon(photon_endpoint, search_query)
            except (httpx.HTTPError, ValueError, TypeError):
                photon_result = None
            if photon_result is not None and (result is None or photon_result["items"]):
                result = photon_result
        if result is None:
            raise PlaceSearchError(
                502, "search_unavailable", "地点搜索暂不可用，请稍后重试。"
            ) from None
    else:
        try:
            result = _fetch_photon(photon_endpoint, search_query)
        except (httpx.HTTPError, ValueError, TypeError):
            raise PlaceSearchError(
                502, "search_unavailable", "地点搜索暂不可用，请稍后重试。"
            ) from None

    with store.db() as conn:
        conn.execute(
            "INSERT INTO venue_geocoder_cache(cache_key,result_json,created_at) VALUES(?,?,?) "
            "ON CONFLICT(cache_key) DO UPDATE SET "
            "result_json=excluded.result_json,created_at=excluded.created_at",
            (cache_key, json.dumps(result, ensure_ascii=False), stamp),
        )
        conn.execute(
            "DELETE FROM venue_geocoder_cache WHERE created_at<? OR cache_key NOT IN "
            "(SELECT cache_key FROM venue_geocoder_cache ORDER BY created_at DESC LIMIT ?)",
            (stamp - SEARCH_CACHE_SECONDS, SEARCH_CACHE_LIMIT),
        )
    return result
