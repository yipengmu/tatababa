import datetime
import re
import secrets
import subprocess
import threading
from pathlib import Path

from flask import Flask, abort, jsonify, request, send_file
from werkzeug.exceptions import HTTPException

from . import phone
from .library import (
    AUDIO,
    FF,
    directory,
    load,
    new_project,
    projects,
    recommend,
    save,
    scan,
    thumbnail,
)
from .render import render

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 24 * 1024 * 1024
jobs = {}
busy = set()
lock = threading.RLock()
phone_lock = threading.Lock()
token = secrets.token_urlsafe()


@app.before_request
def guard():
    if request.host.split(":")[0] not in ("127.0.0.1", "localhost"):
        abort(403)
    if request.method == "POST" and request.headers.get("X-YearCut") != token:
        abort(403)


@app.errorhandler(Exception)
def problem(e):
    return jsonify(error=str(e)), e.code if isinstance(e, HTTPException) else 400


@app.get("/")
def home():
    return app.send_static_file("index.html")


@app.get("/health")
def health():
    return jsonify(app="yearcut")


@app.get("/api")
def index():
    return jsonify(token=token, projects=projects())


@app.post("/new")
def create():
    data = request.get_json()
    p = new_project(data["name"], data["year"])
    save(p)
    return p


@app.get("/p/<key>")
def project(key):
    return load(key)


def validated(p, data):
    for field, values in [("ratio", ["16:9", "9:16"]), ("style", ["纪实", "纯影像"])]:
        if data[field] not in values:
            raise ValueError(field)
        p[field] = data[field]
    p["volume"] = max(0, min(100, int(data["volume"])))
    p["summary"] = str(data["summary"])[:50000]
    music = data["music"]
    if music and (not Path(music).is_file() or Path(music).suffix.lower() not in AUDIO):
        raise ValueError("配乐文件无效")
    p["music"] = music
    rows = {r["id"]: r for r in p["items"]}
    if len(data["items"]) != len(rows) or set(rows) != {r["id"] for r in data["items"]}:
        raise ValueError("素材版本不匹配，请先刷新")
    p["items"] = []
    for item in data["items"]:
        row = rows[item["id"]]
        if item["status"] not in ["待选", "保留", "备选", "去掉", "推荐"] or item[
            "transition"
        ] not in ["淡入", "直切"]:
            raise ValueError("选片或转场无效")
        duration = float(item["duration"])
        if not 0.4 <= duration <= 600:
            raise ValueError("时长需在 0.4 至 600 秒之间")
        row["duration"] = duration
        row["date"] = datetime.date.fromisoformat(item["date"]).isoformat()
        for field in ["caption", "title", "location", "note", "status", "transition"]:
            row[field] = str(item[field])[:500]
        p["items"].append(row)
    return p


@app.post("/p/<key>/<action>")
def change(key, action):
    data = request.get_json()
    with lock:
        p = load(key)
        if key in busy:
            raise ValueError("正在导入，请稍后再试")
        if data.get("revision") != p["revision"]:
            raise ValueError("另一个窗口更新了项目，请刷新后继续")
        if action == "save":
            save(validated(p, data))
            return {"revision": p["revision"]}
        if action == "grid":
            if not phone_lock.acquire(False):
                raise ValueError("手机正在使用中")
            try:
                return phone.grid(p, data["mode"], int(data.get("offset", 0)))
            finally:
                phone_lock.release()
        if action == "recommend":
            save(recommend(p))
            return p
        if action not in ["scan", "download", "export"]:
            abort(404)
        if action != "export":
            busy.add(key)
        job = secrets.token_hex(10)
        state = jobs[job] = dict(progress=0, done=False)

    def work():
        def progress(n):
            state["progress"] = n

        try:
            if action == "export":
                dest = render(p, int(data["quality"]), progress)
                state.update(path=str(dest), url=f"/media/{key}/export/{dest.name}")
            else:
                if action == "scan":
                    state["result"] = scan(
                        p, data["folder"], data["yearOnly"], progress
                    )
                    save(p)
                else:
                    if not phone_lock.acquire(False):
                        raise ValueError("手机正在使用中")
                    try:
                        state["result"] = phone.download(p, data, progress)
                    finally:
                        phone_lock.release()
        except Exception as e:
            state["error"] = str(e)
        finally:
            with lock:
                if action != "export":
                    busy.discard(key)
                state["done"] = True

    threading.Thread(target=work, daemon=True).start()
    return dict(job=job)


@app.get("/job/<job>")
def job_status(job):
    return jobs[job]


@app.get("/media/<key>/<kind>/<name>")
def media(key, kind, name):
    if kind == "thumb" and re.fullmatch(r"[a-zA-Z0-9_-]+", name):
        return send_file(directory(key) / "thumbs" / (name + ".jpg"), max_age=86400)
    p = load(key)
    if kind == "export" and Path(name).name == name and name.endswith(".mp4"):
        return send_file(directory(key) / "exports" / name, as_attachment=True)
    if kind in ["master", "music"] and p.get(kind):
        return send_file(p[kind], conditional=True)
    if kind == "wave" and p.get("music"):
        import array

        raw = subprocess.check_output(
            [
                FF,
                "-v",
                "error",
                "-i",
                p["music"],
                "-vn",
                "-ac",
                "1",
                "-ar",
                "8000",
                "-t",
                "1800",
                "-f",
                "s16le",
                "-",
            ]
        )
        samples = array.array("h", raw)
        step = max(1, len(samples) // 1400)
        return jsonify(
            [
                max(map(abs, samples[i : i + step])) / 32768
                for i in range(0, len(samples), step)
            ]
        )
    if kind in ["thumb", "clip"]:
        row = next(x for x in p["items"] if x["id"] == name)
        if kind == "clip" and row["video"]:
            return send_file(row["path"], conditional=True)
        return send_file(thumbnail(p, row))
    abort(404)
