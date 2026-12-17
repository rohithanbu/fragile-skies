"""Assign each airport to one of nine world regions.

OpenFlights has no region column. The IANA time-zone name (``Europe/Paris``,
``America/Bogota``...) gives the continent for ~87 % of airports; the
remaining rows (missing tz) inherit the most common region of their
country. Two refinements split oversized continents into regions that
matter for airspace closures: the Americas into North/Central vs South,
and Asia into Middle East / South Asia / East & Southeast Asia / Central Asia.
"""
from __future__ import annotations

import pandas as pd

SOUTH_AMERICA = {
    "Argentina", "Bolivia", "Brazil", "Chile", "Colombia", "Ecuador", "Guyana",
    "Paraguay", "Peru", "Suriname", "Uruguay", "Venezuela", "French Guiana",
    "Falkland Islands",
}
MIDDLE_EAST = {
    "Bahrain", "Iran", "Iraq", "Israel", "Jordan", "Kuwait", "Lebanon", "Oman",
    "Qatar", "Saudi Arabia", "Syria", "United Arab Emirates", "Yemen",
    "West Bank", "Palestine",
}
SOUTH_ASIA = {"India", "Pakistan", "Bangladesh", "Sri Lanka", "Nepal", "Bhutan",
              "Maldives", "Afghanistan", "British Indian Ocean Territory"}
CENTRAL_ASIA = {"Kazakhstan", "Uzbekistan", "Turkmenistan", "Kyrgyzstan",
                "Tajikistan", "Mongolia", "Russia", "Georgia", "Armenia", "Azerbaijan"}

REGIONS = [
    "North & Central America", "South America", "Europe", "Africa",
    "Middle East", "South Asia", "East & Southeast Asia",
    "Russia & Central Asia", "Oceania",
]


def _region(tz: str | float, country: str) -> str | None:
    if country in MIDDLE_EAST:
        return "Middle East"
    if country in SOUTH_ASIA:
        return "South Asia"
    if country in CENTRAL_ASIA:
        return "Russia & Central Asia"
    if country in SOUTH_AMERICA:
        return "South America"
    if not isinstance(tz, str) or "/" not in tz:
        return None
    head = tz.split("/")[0]
    if head == "America":
        return "North & Central America"
    if head == "Europe":
        return "Europe"
    if head == "Africa":
        return "Africa"
    if head == "Asia":
        return "East & Southeast Asia"
    if head in ("Australia", "Pacific"):
        return "Oceania"
    if head == "Indian":
        return "Africa" if country in {"Mauritius", "Reunion", "Mayotte", "Seychelles",
                                        "Comoros", "Madagascar"} else "South Asia"
    if head == "Atlantic":
        return "Europe" if country in {"Iceland", "Faroe Islands", "Portugal", "Spain"} else (
            "Africa" if country in {"Cape Verde", "Saint Helena"} else "North & Central America")
    if head == "Antarctica":
        return "Oceania"
    return None


def assign_regions(airports: pd.DataFrame) -> pd.DataFrame:
    airports = airports.copy()
    airports["region"] = [_region(tz, c) for tz, c in zip(airports["tz"], airports["country"])]
    by_country = (airports.dropna(subset=["region"]).groupby("country")["region"]
                  .agg(lambda s: s.value_counts().index[0]))
    fill = airports["country"].map(by_country)
    airports["region"] = airports["region"].fillna(fill)

    # last resort: longitude/latitude boxes
    def box(row):
        lat, lon = row["lat"], row["lon"]
        if lon < -30:
            return "South America" if lat < 12 else "North & Central America"
        if lon > 110 and lat < -5:
            return "Oceania"
        if lon > 60:
            return "East & Southeast Asia"
        if lat > 35:
            return "Europe"
        return "Africa"

    missing = airports["region"].isna()
    airports.loc[missing, "region"] = airports[missing].apply(box, axis=1)
    return airports
