"""Test the exact shipped engine without reading or writing the user's library."""

import json
import os
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen


@contextmanager
def launch(folder):
    with subprocess.Popen(
        [sys.argv[1]],
        env={**os.environ, "YEARCUT_HOME": folder},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    ) as engine:
        try:
            info = json.loads(engine.stdout.readline())
            origin = f"http://127.0.0.1:{info['port']}"
            try:
                urlopen(origin + "/api", timeout=5)
            except HTTPError as error:
                assert error.code == 403
            else:
                raise AssertionError("Missing session check")
            headers = {"Cookie": "yearcutSession=" + info["secret"]}

            def api(path, data=None):
                request = Request(
                    origin + path,
                    data=json.dumps(data).encode() if data else None,
                    headers=headers,
                )
                with urlopen(request, timeout=5) as response:
                    return json.load(response)

            state = api("/api")
            headers.update(
                {"X-YearCut": state["token"], "Content-Type": "application/json"}
            )
            yield info["project"], api
        finally:
            engine.stdin.close()
            engine.wait(timeout=8)
            assert engine.returncode == 0


with tempfile.TemporaryDirectory() as root:
    previous = Path(root) / "0123456789ab"
    previous.mkdir()
    (previous / "project.json").write_text(
        json.dumps(dict(id=previous.name, year=2027, name="旧示例", demo=True))
    )
    with launch(root) as (key, api):
        assert key != previous.name and api("/p/" + key)["demo"]
        new = api("/new", {"name": "年度测试", "year": 2026})["id"]
        api("/recent", {"id": new})
    with launch(root) as (key, api):
        assert key == new and len(api("/api")["projects"]) == 3
        print(
            "PASS: authenticated session, recent project, relaunch and clean shutdown"
        )
