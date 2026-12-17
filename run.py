#!/usr/bin/env python3
"""Start the Fragile Skies explorer.

    python run.py              # serve web/ on http://localhost:8000 and open a browser
    python run.py --port 9000 --no-browser
    python run.py --build      # full project only: rebuild web/data from the raw OpenFlights files first

The app is a static page; the server only exists because browsers refuse to
load JSON and Web Workers from file:// URLs. Only the Python standard library
is needed to run it. The ready-made data files are in web/data/.
"""
from __future__ import annotations

import argparse
import functools
import importlib.util
import http.server
import sys
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--build", action="store_true", help="run the data pipeline before serving")
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()

    if args.build or not (WEB / "data" / "network.json").exists():
        if importlib.util.find_spec("fragile_skies") is None:
            sys.exit("The data-building code is not part of this copy, so --build is not available. "
                     "Run 'python run.py' without --build: the ready-made data is in web/data/."
                     if args.build else
                     "web/data/network.json is missing. Download the project again: it includes the data in web/data/.")
        from fragile_skies.pipeline import main as build
        print("Building data files (a few minutes the first time)...")
        build([])

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(WEB))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    url = f"http://localhost:{args.port}/"
    print(f"Fragile Skies running at {url}   (study mode: {url}?study=1)   Ctrl+C to stop")
    if not args.no_browser:
        threading.Timer(0.6, webbrowser.open, args=(url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()
        sys.exit(0)


if __name__ == "__main__":
    main()
