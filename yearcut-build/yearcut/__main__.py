import argparse
import json
import threading
import webbrowser
from datetime import date

from .library import load, new_project, projects, save, scan
from .render import render


def main():
    cli = argparse.ArgumentParser(prog="yearcut")
    cli.add_argument(
        "action",
        nargs="?",
        default="studio",
        choices=["studio", "list", "create", "scan", "render", "demo"],
    )
    cli.add_argument("--year", type=int, default=date.today().year)
    cli.add_argument("--name", default="年度回顾")
    cli.add_argument("--project")
    cli.add_argument("--folder")
    cli.add_argument("--port", type=int, default=7317)
    cli.add_argument("--quality", type=int, default=720)
    cli.add_argument("--open", action="store_true")
    cli.add_argument("--reuse", action="store_true", help="复用同年份四季示例")
    args = cli.parse_args()
    if args.action == "studio":
        from .studio import app

        url = f"http://127.0.0.1:{args.port}/"
        if args.open:
            threading.Timer(1, webbrowser.open, args=(url,)).start()
        app.run(host="127.0.0.1", port=args.port, threaded=True)
    elif args.action == "list":
        print(json.dumps(projects(), ensure_ascii=False))
    elif args.action == "create":
        p = new_project(args.name, args.year)
        save(p)
        print(p["id"])
    elif args.action == "demo":
        from .sample import demo

        print(demo(args.year, reuse=args.reuse))
    elif args.action == "scan" and args.project and args.folder:
        p = load(args.project)
        print(scan(p, args.folder))
        save(p)
    elif args.action == "render" and args.project:
        print(render(load(args.project), args.quality))
    else:
        cli.error("请指定 --project，扫描时还需要 --folder")


if __name__ == "__main__":
    main()
