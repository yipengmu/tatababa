import os
import subprocess
import uuid
from functools import lru_cache
from pathlib import Path

from imageio_ffmpeg import read_frames
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

from .library import FF, directory


@lru_cache
def font(size):
    for name in [
        os.getenv("YEARCUT_FONT"),
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "C:/Windows/Fonts/msyh.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "DejaVuSans.ttf",
    ]:
        if name and Path(name).exists():
            return ImageFont.truetype(name, size)
    return ImageFont.load_default(size=size)


def still(item, size):
    if not item["path"]:
        return Image.new("RGB", size, "#15212a")
    with Image.open(item["path"]) as src:
        src.draft("RGB", size)
        image = ImageOps.exif_transpose(src).convert("RGB")
        if item.get("rotate"):
            image = image.rotate(item["rotate"], expand=True)
        return image


def layout(p, item, im, size):
    w, h = size
    u = min(size) / 720
    img = (
        ImageOps.fit(im, (max(1, w // 12), max(1, h // 12)))
        .filter(ImageFilter.GaussianBlur(6))
        .resize(size)
    )
    bg = ImageEnhance.Brightness(img).enhance(0.27)
    draw = ImageDraw.Draw(bg)

    def line(y, text, pt, fill):
        if not text:
            return
        f = font(int(pt * u))
        while draw.textlength(text, font=f) > w * 0.92 and f.size > 10:
            f = font(f.size - 1)
        draw.text((w / 2, h * y), text, anchor="mm", font=f, fill=fill)

    if not item["path"]:
        line(0.45, item["title"], 46, "white")
        line(0.58, item["caption"], 28, "#fbd693")
        return bg
    picture = ImageOps.contain(im, (w, int(h * 0.695)), Image.Resampling.LANCZOS)
    bg.paste(picture, ((w - picture.width) // 2, (h - picture.height) // 2))
    if p["style"] != "纯影像":
        line(0.045, item["date"][:7].replace("-", "  /  "), 20, "#ffdc9a")
        line(0.105, item["title"], 32, "white")
        line(0.892, item["caption"].rstrip("。"), 26, "white")
        line(0.954, item["location"], 21, "#ffdc9a")
    return bg


def video_frames(item, count, fps):
    frames = read_frames(
        item["path"], output_params=["-vf", f"fps={fps},scale=1024:-2"]
    )
    try:
        info = next(frames)
        im = None
        for _ in range(count):
            raw = next(frames, None)
            if raw:
                im = Image.frombytes("RGB", info["size"], raw)
            if im is None:
                raise ValueError("无法读取视频")
            yield im
    finally:
        frames.close()


def timeline(p, size, progress):
    clips = [i for i in p["items"] if i["status"] == "保留"]
    if not clips:
        raise ValueError("请先保留至少一个镜头")
    prev = None
    end = 0
    offset = 0
    for k, item in enumerate(clips):
        end += item["duration"]
        count = round(end * 25) - offset
        offset += count
        if item["video"]:
            movie = video_frames(item, count, 25)
        else:
            pic = layout(p, item, still(item, size), size)
        for i in range(count):
            if item["video"]:
                pic = layout(p, item, next(movie), size)
            if prev and i < 6 and item["transition"] == "淡入":
                yield Image.blend(prev, pic, (i + 1) / 6)
            else:
                yield pic
        prev = pic
        progress(round((k + 1) * 98 / len(clips)))


def render(p, quality, progress=print):
    if quality not in [360, 720, 1080]:
        raise ValueError("不支持的分辨率")
    if not any(i["status"] == "保留" for i in p["items"]):
        raise ValueError("请先保留至少一个镜头")
    size = (quality, quality * 16 // 9)
    if p["ratio"] == "16:9":
        size = size[::-1]
    folder = directory(p["id"]) / "exports"
    folder.mkdir(exist_ok=True)
    dest = folder / f"YearCut-{p['year']}-{uuid.uuid4().hex[:8]}.mp4"
    tmp = dest.with_suffix(".tmp.mp4")
    args = [
        FF,
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        "%dx%d" % size,
        "-r",
        "25",
        "-i",
        "pipe:0",
    ]
    if p.get("music"):
        args += [
            "-i",
            p["music"],
            "-map",
            "0:v",
            "-map",
            "1:a:0",
            "-af",
            f"volume={p['volume'] / 100},apad",
            "-shortest",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
        ]
    args += [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(tmp),
    ]
    process = subprocess.Popen(args, stdin=subprocess.PIPE)
    try:
        for frame in timeline(p, size, progress):
            process.stdin.write(frame.tobytes())
        process.stdin.close()
        if process.wait():
            raise ValueError("编码失败，请检查音频与视频素材")
        tmp.replace(dest)
        return dest
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        if not process.stdin.closed:
            try:
                process.stdin.close()
            except BrokenPipeError:
                pass
        tmp.unlink(missing_ok=True)
