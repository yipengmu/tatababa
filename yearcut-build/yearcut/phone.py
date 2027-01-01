"""Read a single authorized Android device and the visible album UI."""

import base64
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from datetime import date, timedelta
from io import BytesIO
from pathlib import Path

from PIL import Image

from .library import (
    add,
    directory,
    fingerprint,
    order_new_items,
    recommend,
    save,
    similarity,
)

CAMERA = "/sdcard/DCIM/Camera"
DOWNLOAD = "/sdcard/DCIM/qinbaobao"


def adb(*args):
    tool = (
        os.getenv("YEARCUT_ADB")
        or shutil.which("adb")
        or str(Path.home() / "Library/Android/sdk/platform-tools/adb")
    )
    if not Path(tool).is_file():
        raise ValueError("请安装 Android Platform Tools 并配置 adb")
    res = subprocess.run([tool, "-d", *args], capture_output=True, timeout=55)
    if res.returncode:
        raise ValueError(
            "请连接一台已授权的 USB 手机并解锁。"
            + res.stderr.decode(errors="replace")[:180]
        )
    return res.stdout


def shell(*args):
    return adb("shell", *args).decode(errors="replace").strip()


def listing(folder):
    return {
        n
        for n in shell("ls", "-1", folder).splitlines()
        if re.fullmatch(r"[\w.-]+\.(?:jpe?g|png|heic|webp)", n, re.I)
    }


def screen():
    return Image.open(BytesIO(adb("exec-out", "screencap", "-p"))).convert("RGB")


def nodes():
    raw = adb("exec-out", "uiautomator", "dump", "/dev/tty")
    if b"</hierarchy>" not in raw:
        raise ValueError("未读到界面，请解锁手机并打开亲宝宝相册")
    tree = ET.fromstring(
        raw[raw.index(b"<hierarchy") :].split(b"</hierarchy>")[0] + b"</hierarchy>"
    )
    rows = []
    for n in tree.iter("node"):
        a = n.attrib
        coords = list(map(int, re.findall(r"\d+", a["bounds"])))
        if len(coords) == 4:
            rows.append(
                (
                    a.get("package", ""),
                    a.get("text") or a.get("content-desc", ""),
                    coords,
                )
            )
    if not any("qinbaobao" in n[0].lower() for n in rows):
        raise ValueError("请切到亲宝宝前台，确认手机已解锁")
    return rows


def encoded(image):
    image = image.copy()
    image.thumbnail((690, 1150))
    out = BytesIO()
    image.save(out, "JPEG", quality=84)
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()


def grid(p, mode, offset=0):
    if mode not in ("camera", "album") or offset < 0:
        raise ValueError("概览参数无效")
    folder = directory(p["id"]) / "pending"
    serial = adb("get-serialno").decode().strip()
    folder.mkdir(exist_ok=True)
    choices = []
    if mode == "camera":
        files = sorted(n for n in listing(CAMERA) if str(p["year"]) in n)
        batch = files[offset : offset + 48]
        seen = []
        for name in batch:
            pic = None
            if name.lower().endswith((".jpg", ".jpeg")):
                # Skip tiny files rather than transfer a complete JPEG before confirmation.
                path = CAMERA + "/" + name
                header = adb(
                    "exec-out",
                    f"test $(stat -c %s {path}) -gt 98304 && head -c 98304 {path} || true",
                )
                start = header.find(b"\xff\xd8\xff", 3)
                try:
                    if start >= 0:
                        pic = Image.open(BytesIO(header[start:])).convert("RGB")
                except OSError:
                    pass
            sig = fingerprint(pic) if pic else None
            suggested = pic is not None and all(
                similarity(sig, s) > 8 for s in seen[-7:]
            )
            if pic:
                seen.append(sig)
            choices.append(
                dict(name=name, src=encoded(pic) if pic else "", suggest=suggested)
            )
        data = dict(mode=mode, total=len(files), offset=offset)
    else:
        rows = nodes()
        im = screen()
        overview(rows, im, p["year"])
        im.save(folder / "grid.png")
        w, h = im.size
        seen = []
        boxes = set()
        for package, text, box in rows:
            x, y, r, b = box
            if "qinbaobao" not in package.lower() or not (
                w * 0.14 < r - x < w * 0.48
                and abs((b - y) - (r - x)) < w * 0.04
                and y > h * 0.08
            ):
                continue
            if tuple(box) in boxes:
                continue
            boxes.add(tuple(box))
            pic = im.crop(box)
            if pic.convert("L").getextrema()[1] - pic.convert("L").getextrema()[0] < 8:
                continue
            sig = fingerprint(pic)
            choices.append(
                dict(
                    x=(x + r) // 2,
                    y=(y + b) // 2,
                    src=encoded(pic),
                    suggest=all(similarity(sig, s) > 8 for s in seen[-7:]),
                )
            )
            seen.append(sig)
        data = dict(mode="album", screen=encoded(im), width=w, height=h)
    data["choices"] = choices
    data["serial"] = adb("get-serialno").decode().strip()
    if serial != data["serial"]:
        raise ValueError("设备已切换")
    data["batch"] = str(time.time_ns())
    (folder / "batch.json").write_text(json.dumps(data))
    return data


def tap(x, y):
    shell("input", "tap", str(int(x)), str(int(y)))
    time.sleep(0.72)


def vision(image):
    """Read visible Chinese controls if an Android view does not expose text."""
    if sys.platform != "darwin" or not shutil.which("swift"):
        return []
    with tempfile.TemporaryDirectory() as tmp:
        png = Path(tmp) / "screen.png"
        image.save(png)
        cmd = ["swift", str(Path(__file__).with_name("ocr.swift")), str(png)]
        result = subprocess.run(cmd, capture_output=True, timeout=90)
        if result.returncode:
            return []
        return [
            (
                "vision",
                x["label"].strip(),
                [round(a * b) for a, b in zip(x["rect"], image.size * 2)],
            )
            for x in json.loads(result.stdout)
        ]


def overview(rows, image, year):
    def title(source):
        for _, text, (_, top, _, _) in source:
            if top > image.height * 0.14:
                continue
            label = text.replace(" ", "")
            if label == "所有照片":
                return label
            month = re.fullmatch(r"(\d{4})年(\d{1,2})月", label)
            if month:
                if int(month[1]) != year:
                    raise ValueError("相册年份与项目不同")
                return label

    found = title(rows) or title(vision(image))
    if not found:
        raise ValueError("请在亲宝宝打开「所有照片」或对应年份的月份网格")
    return found


def detail(rows, image, year):
    def stamp(source):
        for _, text, (_, top, _, _) in source:
            if top > image.height * 0.13:
                continue
            s = text.replace(" ", "")
            if s in ("今天", "昨天"):
                return date.today() - timedelta(days=int(s == "昨天"))
            m = re.fullmatch(r"(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日", s)
            if m:
                return date(int(m[1] or year), int(m[2]), int(m[3]))

    day = stamp(rows)

    def notes(source):
        return [
            t
            for _, t, (_, y, _, _) in source
            if image.height * 0.845 < y < image.height * 0.935
            and 1 < len(t) < 200
            and "/" not in t
            and not t.isdigit()
        ]

    text = notes(rows)
    if not day or not text:
        labels = vision(image)
        day = day or stamp(labels)
        text = text or notes(labels)
    if not day or day.year != year or any(t == "所有照片" for _, t, _ in rows):
        raise ValueError("详情日期与项目不匹配，请核实相册年份与页面")
    return day.isoformat(), " ".join(dict.fromkeys(text))


def dots(image):
    """Require three evenly spaced bright dots in a dark detail-page toolbar."""
    w, h = image.size
    left, top = int(0.85 * w), int(0.052 * h)
    crop = image.crop((left, top, int(0.99 * w), int(0.098 * h))).convert("L")
    mask = crop.point(lambda v: 255 if v > 182 else 0)
    xs, ys = mask.getprojection()
    ranges = list(re.finditer("1+", "".join(map(str, xs))))
    if len(ranges) != 3 or sum(ys) > w * 0.02:
        return None
    centers = [(v.start() + v.end()) / 2 for v in ranges]
    if any(not 0.003 * w <= len(v[0]) <= 0.017 * w for v in ranges):
        return None
    if abs(centers[0] + centers[2] - centers[1] * 2) > w * 0.005:
        return None
    if not 0.027 * w < centers[2] - centers[0] < 0.066 * w:
        return None
    _, y, _, b = mask.getbbox()
    return left + centers[1], top + (y + b) / 2


def find_control(rows, names):
    matches = {
        (int((x + r) / 2), int((y + b) / 2))
        for _, label, (x, y, r, b) in rows
        if label.strip() in names
    }
    return matches.pop() if len(matches) == 1 else None


def album_download(point, baseline, year):
    rows = nodes()
    current = screen()
    overview(rows, current, year)
    if baseline.size != current.size:
        raise ValueError("概览尺寸已变化，请重新读取")
    x, y = point
    if not 0 < x < current.width or not current.height * 0.105 < y < current.height:
        raise ValueError("选点超出概览")
    radius = current.width * 0.095
    tile = (x - radius, y - radius, x + radius, y + radius)
    if (
        similarity(fingerprint(baseline), fingerprint(current)) > 4
        or similarity(fingerprint(baseline.crop(tile)), fingerprint(current.crop(tile)))
        > 3
    ):
        raise ValueError("概览画面已变化，请重新读取")
    tap(x, y)
    rows = nodes()
    photo = screen()
    day, note = detail(rows, photo, year)
    more = find_control(rows, ["更多", "更多操作", "…", "..."]) or dots(photo)
    if not more or more[0] < photo.width * 0.75 or more[1] > photo.height * 0.14:
        raise ValueError("未找到右上角的更多按钮，请检查详情页")
    before = (
        listing(DOWNLOAD)
        if shell("test -d " + DOWNLOAD + " && echo yes || echo no") == "yes"
        else set()
    )
    tap(*more)
    labels = ["下载", "保存到手机", "保存到相册", "下载原图"]
    menu = nodes()
    button = find_control(menu, labels) or find_control(vision(screen()), labels)
    if not button or button[1] < photo.height * 0.5:
        raise ValueError("未找到唯一的下载按钮，请检查菜单")
    tap(*button)
    for _ in range(20):
        time.sleep(0.5)
        if (
            not before
            and shell("test -d " + DOWNLOAD + " && echo yes || echo no") != "yes"
        ):
            continue
        diff = listing(DOWNLOAD) - before
        if len(diff) > 1:
            raise ValueError("出现多个新文件，请检查手机相册")
        if diff:
            return diff.pop(), day, note
    raise ValueError("未检测到新文件，请检查下载目录和相册权限")


def download(p, data, progress):
    folder = directory(p["id"]) / "pending"
    batch = json.loads((folder / "batch.json").read_text())
    if (
        batch["batch"] != data["batch"]
        or batch["serial"] != adb("get-serialno").decode().strip()
    ):
        raise ValueError("设备或页面发生变化，请更新概览")
    camera = batch["mode"] == "camera"
    if data.get("confirmed") is not True:
        raise ValueError("请先确认下载所选原图")
    selected = list(dict.fromkeys(data["selected"]))
    if any(type(i) is not int or not 0 <= i < len(batch["choices"]) for i in selected):
        raise ValueError("选择无效")
    chosen = [batch["choices"][i] for i in selected]
    if not camera:
        chosen.extend(dict(x=int(x), y=int(y)) for x, y in data.get("points", []))
        with Image.open(folder / "grid.png") as png:
            baseline = png.copy()
    if not chosen:
        raise ValueError("请选择照片")
    for i, row in enumerate(chosen):
        stamp = note = ""
        if batch["serial"] != adb("get-serialno").decode().strip():
            raise ValueError("设备已切换")
        if camera:
            name = row["name"]
        else:
            name, stamp, note = album_download(
                (row["x"], row["y"]), baseline, p["year"]
            )
        local = directory(p["id"]) / "originals" / batch["batch"]
        local.mkdir(parents=True, exist_ok=True)
        adb("pull", (CAMERA if camera else DOWNLOAD) + "/" + name, str(local / name))
        previous = len(p["items"])
        result = add(
            p,
            local / name,
            data.get("album") or ("手机相机" if camera else "亲宝宝"),
            stamp,
            note,
            True,
        )
        if result == "outside":
            raise ValueError("照片拍摄年份与项目不同，已跳过入库")
        order_new_items(p, previous)
        save(recommend(p))
        if not camera:
            shell("input", "keyevent", "4")
            time.sleep(0.85)
        progress(i + 1)
    return len(chosen)
