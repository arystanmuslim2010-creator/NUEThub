"""Package owner-only REF/APP evidence without credentials or browser state."""

import argparse
import json
from hashlib import sha256
from html import escape
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from PIL import Image, ImageChops, ImageDraw, ImageStat


def screenshot(directory, name):
    if Path(name).name != name or not name.endswith(".png"):
        raise ValueError(f"Invalid screenshot filename: {name}")
    return directory / name


def collect(output, revision, motion, series, workflows, review):
    manifest = []
    index = [
        '<!doctype html><html lang="ru"><meta charset="utf-8"><title>NUEThub REF / APP</title>',
        '<style>body{max-width:1440px;margin:2rem auto;padding:0 1rem;font:16px system-ui;background:#1a1814;color:#faf9f5}'
        'a{color:#f2cc82}details{border-top:1px solid #686052;padding:.8rem 0}'
        'summary{cursor:pointer}img,video{width:100%;height:auto}pre{overflow:auto}</style>',
        '<h1>NUEThub · REF / APP</h1>',
        f'<p>Кандидат <code>{escape(revision)}</code>. Слева эталон, справа локальная сборка. '
        'Снимки содержат синтетические данные. Статус CAPTURED означает, что обе стороны снимка доступны.</p>',
        '<h2>Diamonds · движение</h2>',
    ]
    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=6) as archive:
        if review:
            archive.write(review, "review.md")
            index.append('<p><a href="review.md">Изменения и незакрытые критерии</a></p>')
        for name in ("ref", "app"):
            path = motion / f"diamonds-{name}.webm"
            video = f"diamonds/{path.name}"
            archive.write(path, video)
            index.append(f'<details><summary>{name.upper()}</summary><video controls preload="metadata" src="{video}"></video></details>')
        for folder in series:
            index.append(f"<h2>{escape(folder.name)}</h2>")
            pairs = json.loads((folder / "index.json").read_text(encoding="utf-8"))
            for row in pairs:
                ref, app = (screenshot(folder, row[key]) for key in ("ref", "app"))
                name = ref.name.replace("-ref.png", "")
                directory = f"comparisons/{folder.name}/{name}"
                with Image.open(ref) as ref_image, Image.open(app) as app_image:
                    left, right = ref_image.convert("RGB"), app_image.convert("RGB")
                    composite = Image.new("RGB", (left.width + right.width, left.height + 28), "#3a342c")
                    composite.paste(left, (0, 28))
                    composite.paste(right, (left.width, 28))
                    labels = ImageDraw.Draw(composite)
                    labels.text((9, 8), "REF", fill="white")
                    labels.text((left.width + 9, 8), "APP", fill="white")
                    buffer = BytesIO()
                    composite.save(buffer, format="JPEG", quality=88)
                    if row["route"] == "landing":
                        area = (950, 140, 1410, 765) if row["width"] == 1440 else (97, 108, 320, 232)
                        delta = ImageChops.difference(left.crop(area), right.crop(area))
                        row["fieldRGBMeanError"] = [round(channel, 3) for channel in ImageStat.Stat(delta).mean]
                row["series"] = folder.name
                row["ref"], row["app"] = f"{directory}/{ref.name}", f"{directory}/{app.name}"
                row["compare"] = f"{directory}/compare.jpg"
                row["visualStatus"] = "BLOCKED" if row.get("appIssue") or row.get("alerts") else "CAPTURED"
                row.setdefault("review", {"status": "unresolved", "note": "Visual acceptance for this pair remains open."})
                archive.write(ref, row["ref"])
                archive.write(app, row["app"])
                archive.writestr(row["compare"], buffer.getvalue())
                full = ""
                if row.get("fullRef") and row.get("fullApp"):
                    for key in ("fullRef", "fullApp"):
                        path = screenshot(folder, row[key])
                        row[key] = f"{directory}/{path.name}"
                        archive.write(path, row[key])
                    full = f' · Полные страницы <a href="{row["fullRef"]}">REF</a> / <a href="{row["fullApp"]}">APP</a>'
                caption = escape(f'{row["route"]} · {row["width"]} × {row["height"]} · {row["theme"]} · {row["visualStatus"]}')
                index.append(f'<details><summary>{caption}</summary><img loading="lazy" src="{row["compare"]}" alt="{caption}">'
                             f'<p><a href="{row["ref"]}">REF</a> · <a href="{row["app"]}">APP</a>{full}</p>'
                             f'<pre>{escape(json.dumps(row, ensure_ascii=False, indent=2))}</pre></details>')
                manifest.append(row)
        if workflows:
            index.append("<h2>Функциональные сценарии APP</h2>")
            for path in sorted(workflows.glob("*.png")):
                link = f"workflow/{path.name}"
                archive.write(path, link)
                index.append(f'<details><summary>{escape(path.stem)}</summary><img loading="lazy" src="{link}" alt="{escape(path.stem)}"></details>')
            archive.write(workflows / "workflow-results.json", "workflow/workflow-results.json")
        archive.writestr("index.html", "\n".join(index))
        archive.writestr("manifest.json", json.dumps({"revision": revision, "cases": manifest}, ensure_ascii=False, indent=2))

    with ZipFile(output) as archive:
        bad_file = archive.testzip()
        if bad_file:
            raise ValueError(f"Corrupted ZIP entry: {bad_file}")
    with output.open("rb") as file:
        digest = sha256()
        for block in iter(lambda: file.read(65536), b""):
            digest.update(block)
    print(f"{len(manifest)} pairs · {output.stat().st_size} bytes · SHA-256 {digest.hexdigest()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--motion", required=True, type=Path)
    parser.add_argument("--workflows", type=Path)
    parser.add_argument("--review", type=Path)
    parser.add_argument("series", type=Path, nargs="+")
    options = parser.parse_args()
    collect(options.output, options.revision, options.motion, options.series, options.workflows, options.review)
