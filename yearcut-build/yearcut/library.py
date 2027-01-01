"""Local projects. A project owns its metadata, never the source library."""

import json
import os
import re
import subprocess
import tempfile
import uuid
from collections import defaultdict
from datetime import datetime
from hashlib import sha256
from pathlib import Path

from imageio_ffmpeg import get_ffmpeg_exe
from PIL import Image, ImageFilter, ImageOps, ImageStat
from pillow_heif import register_heif_opener

register_heif_opener()
ROOT = Path(os.environ.get("YEARCUT_HOME", Path.home() / ".yearcut")).resolve()
FF = get_ffmpeg_exe()
IMAGES = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".avif"}
VIDEOS = {".mov", ".mp4", ".m4v", ".webm"}
AUDIO = {".mp3", ".m4a", ".wav", ".aac", ".flac", ".ogg"} | VIDEOS


def directory(key):
    if not re.fullmatch("[a-f0-9]{12}", key):
        raise ValueError("项目编号无效")
    return ROOT / key


def new_project(name, year):
    if not name.strip() or not 1900 <= int(year) <= 2200:
        raise ValueError("请填写项目名和年份")
    key = uuid.uuid4().hex[:12]
    (directory(key) / "thumbs").mkdir(parents=True)
    return dict(
        id=key,
        name=name.strip(),
        year=int(year),
        items=[],
        music="",
        master="",
        ratio="9:16",
        revision=0,
        summary="",
        volume=85,
        style="纪实",
    )


def save(project):
    folder = directory(project["id"])
    project["revision"] += 1
    with tempfile.NamedTemporaryFile(
        "w", dir=folder, delete=False, encoding="utf8"
    ) as f:
        json.dump(project, f, ensure_ascii=False, indent=1)
    os.replace(f.name, folder / "project.json")


def load(key):
    return json.loads((directory(key) / "project.json").read_text(encoding="utf8"))


def projects():
    ROOT.mkdir(parents=True, exist_ok=True)
    result = []
    for file in sorted(
        ROOT.glob("????????????/project.json"), key=lambda p: -p.stat().st_mtime
    ):
        p = load(file.parent.name)
        result.append({k: p[k] for k in ("id", "name", "year")})
    return result


def capture(path, image=None):
    if image is not None:
        exif = image.getexif()
        stamp = exif.get_ifd(34665).get(36867) or exif.get(306)
        if stamp:
            try:
                return datetime.strptime(
                    str(stamp)[:10], "%Y:%m:%d"
                ).date().isoformat(), "EXIF"
            except ValueError:
                pass
    match = re.search(r"((?:19|20)\d\d)[_.-]?(\d\d)[_.-]?(\d\d)", path.name)
    if match:
        try:
            return datetime(*map(int, match.groups())).date().isoformat(), "文件名"
        except ValueError:
            pass
    return datetime.fromtimestamp(
        path.stat().st_mtime
    ).date().isoformat(), "修改时间·待核实"


def fingerprint(image):
    small = image.convert("L").resize((9, 8))
    pixels = list(small.tobytes())
    return sum((pixels[i] > pixels[i + 1]) << i for i in range(71) if i % 9 != 8)


def similarity(a, b):
    return bin(a ^ b).count("1")


def thumbnail(p, item):
    return directory(p["id"]) / "thumbs" / (item["id"] + ".jpg")


def digest(file):
    h = sha256()
    with file.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def add(p, file, source="本地", date="", note="", year_only=True, uid=None, rotate=0):
    file = Path(file).expanduser().resolve()
    video = file.suffix.lower() in VIDEOS
    if not video and file.suffix.lower() not in IMAGES:
        raise ValueError("格式不支持")
    origin = "相册"
    with Image.open(file) if not video else tempfile.TemporaryDirectory() as raw:
        if not date:
            date, origin = capture(file, None if video else raw)
        if year_only and int(date[:4]) != p["year"]:
            return "outside"
        code = digest(file)
        old = next((x for x in p["items"] if x["id"] == code), None)
        if old:
            if source not in old["sources"]:
                old["sources"].append(source)
            if note and note not in old["note"]:
                old["note"] = (old["note"] + " " + note).strip()
            return "duplicate"
        item = dict(
            id=uid or code,
            path=str(file),
            date=date,
            origin=origin,
            sources=[source],
            status="待选",
            title="",
            caption=note.strip().rstrip("。"),
            location="",
            note=note,
            duration=3,
            video=video,
            rotate=rotate,
            transition="淡入",
            reason="",
        )
        if video:
            subprocess.run(
                [
                    FF,
                    "-loglevel",
                    "error",
                    "-i",
                    str(file),
                    "-frames:v",
                    "1",
                    "-vf",
                    "scale=640:-2",
                    str(thumbnail(p, item)),
                    "-y",
                ],
                check=True,
                timeout=30,
            )
            image = Image.open(thumbnail(p, item)).convert("RGB")
        else:
            raw.draft("RGB", (900, 900))
            image = ImageOps.exif_transpose(raw).convert("RGB")
            if rotate:
                image = image.rotate(rotate, expand=True)
        image.thumbnail((850, 850))
        image.save(thumbnail(p, item), quality=88)
    grey = ImageOps.fit(image.convert("L"), (160, 160))
    contrast = ImageStat.Stat(grey).stddev[0]
    sharp = ImageStat.Stat(
        grey.filter(ImageFilter.FIND_EDGES).crop((3, 3, 157, 157))
    ).mean[0]
    item.update(
        hash=str(fingerprint(image)), score=round(min(sharp, 45) + contrast / 4, 2)
    )
    p["items"].append(item)
    return "added"


def recommend(p):
    days = defaultdict(list)
    topics = set(re.findall(r"[\u4e00-\u9fff]{2}|[a-z]{3,}", p["summary"].lower()))
    for x in p["items"]:
        days[x["date"]].append(x)
    for day in days.values():

        def weight(x):
            text = (x["note"] + x["title"] + x["caption"]).lower()
            event = bool(
                re.search(
                    "第一|生日|毕业|相聚|合影|团圆|入学|全家|搬家|爷爷|姥爷|妈妈|爸爸|兄弟",
                    text,
                )
            )
            hit = any(word in text for word in topics)
            return x.get("score", 0) + 25 * event + 35 * hit, event, hit

        chosen = [int(x["hash"]) for x in day if x["status"] == "保留" and "hash" in x]
        for x in sorted(day, key=lambda a: -weight(a)[0]):
            if x["status"] not in ("推荐", "待选") or "hash" not in x:
                continue
            h = int(x["hash"])
            _, event, hit = weight(x)
            x["status"] = "待选"
            if any(similarity(h, b) <= 8 for b in chosen):
                x["reason"] = "同日近似画面"
            elif len(chosen) >= 3:
                x["reason"] = "同日已有三张候选"
            else:
                chosen.append(h)
                x["status"] = "推荐"
                x["reason"] = (
                    "匹配年度总结"
                    if hit
                    else "家庭事件"
                    if event
                    else "同日画面差异与清晰度"
                )
    return p


def order_new_items(p, previous):
    rows = p["items"]
    if not previous or not any(i["status"] == "保留" for i in rows[:previous]):
        rows.sort(key=lambda x: x["date"])
        return
    # Preserve all previous positions relative to one another, including flashbacks.
    merged = []
    pending = iter(sorted(rows[previous:], key=lambda i: i["date"]))
    new = next(pending, None)
    for old in rows[:previous]:
        while new and new["date"] < old["date"]:
            merged.append(new)
            new = next(pending, None)
        merged.append(old)
    if new:
        merged.append(new)
    p["items"] = merged + list(pending)


def scan(p, folder, year_only=True, progress=None):
    if not str(folder or "").strip():
        raise ValueError("请填写本机文件夹路径")
    folder = Path(folder).expanduser().resolve()
    if not folder.is_dir() or folder == ROOT or ROOT in folder.parents:
        raise ValueError("请输入有效的本地素材目录")
    previous = len(p["items"])
    counts = defaultdict(int)
    for sub, dirs, names in os.walk(folder):
        dirs[:] = [n for n in dirs if not n.startswith(".") and Path(sub, n) != ROOT]
        for name in sorted(names):
            f = Path(sub, name)
            if f.is_symlink() or f.suffix.lower() not in IMAGES | VIDEOS:
                continue
            try:
                counts[add(p, f, folder.name, year_only=year_only)] += 1
            except (OSError, ValueError, subprocess.SubprocessError):
                counts["errors"] += 1
            if progress:
                progress(sum(counts.values()))
    order_new_items(p, previous)
    recommend(p)
    return dict(counts)
