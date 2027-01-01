"""Generate a small synthetic landscape reel outside the source tree."""

import math
import random

from PIL import Image, ImageDraw

from .library import add, directory, load, new_project, projects, save


def demo(year, reuse=False):
    if reuse:
        for entry in projects():
            if entry["year"] == year and load(entry["id"]).get("demo"):
                return entry["id"]
    project = new_project("四季来信", year)
    project["demo"] = True
    scenes = [
        ("春", "湖边的清晨", "#99c8c5", "#f9db99"),
        ("夏", "沿海公路", "#5793ba", "#edf4e2"),
        ("秋", "落日归山", "#ee8669", "#ffdb83"),
        ("冬", "雪后", "#505387", "#ffc5bb"),
    ]
    rng = random.Random(301)
    for k, (season, title, sky, light) in enumerate(scenes):
        for n in range(3):
            w, h = (1280, 800) if n == 1 else (800, 1280)
            im = Image.new("RGB", (w, h), sky)
            draw = ImageDraw.Draw(im, "RGBA")
            x, y = int(w * (0.28 + 0.21 * n)), h // 3
            draw.ellipse((x - 96, y - 96, x + 96, y + 96), fill=light)
            for i in range(5):
                ridge = [
                    (
                        j,
                        h
                        * (
                            0.52
                            + i * 0.08
                            + 0.066 * math.cos(j / 110 + k + i + n)
                            + rng.random() * 0.008
                        ),
                    )
                    for j in range(0, w + 2, 2)
                ]
                draw.polygon(ridge + [(w, h), (0, h)], (19, 39, 54, 40 + i * 30))
            for _ in range(30000):
                draw.point((rng.randrange(w), rng.randrange(h)), (255, 255, 255, 21))
            path = directory(project["id"]) / f"{year}-{3 * k + n + 1:02}-15.jpg"
            im.save(path, quality=93)
            add(project, path, "YearCut Demo")
            project["items"][-1].update(
                title=season, caption=title, status="保留", duration=2
            )
    save(project)
    return project["id"]
