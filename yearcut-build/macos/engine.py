"""Private, single-session Studio process owned by the desktop app."""

import json
import re
import secrets
import sys
import threading

from flask import abort, request
from werkzeug.serving import make_server

from yearcut.library import ROOT, directory
from yearcut.sample import demo
from yearcut.studio import app


def main():
    secret = secrets.token_hex(32)
    recent = ROOT / (".windows-recent" if sys.platform == "win32" else ".mac-recent")
    last = recent.read_text().strip() if recent.is_file() else ""
    if (
        not re.fullmatch(r"[a-f0-9]{12}", last)
        or not (directory(last) / "project.json").is_file()
    ):
        # An edited Skill demo may already contain private media.
        last = demo(2027)
        recent.write_text(last)

    @app.before_request
    def session():
        if request.cookies.get("yearcutSession") != secret:
            abort(403)

    @app.after_request
    def restrict(response):
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; frame-ancestors 'none'; object-src 'none'"
        )
        return response

    @app.post("/recent")
    def remember():
        key = request.get_json()["id"]
        if not (directory(key) / "project.json").is_file():
            abort(404)
        recent.write_text(key)
        return {"ok": True}

    server = make_server("127.0.0.1", 0, app, threaded=True)
    print(
        json.dumps(dict(port=server.server_port, secret=secret, project=last)),
        flush=True,
    )

    def monitor():
        sys.stdin.buffer.read()
        server.shutdown()

    threading.Thread(target=monitor, daemon=True).start()
    server.serve_forever()


if __name__ == "__main__":
    main()
