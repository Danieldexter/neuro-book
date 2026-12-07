from pathlib import Path
import json
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
dist = root / "dist"
version = json.loads((dist / "package.json").read_text())["version"]
archive = root / "release" / f"nbook-agent-comments-{version}-dist.zip"
archive.parent.mkdir(exist_ok=True)
with ZipFile(archive, "w", ZIP_DEFLATED) as bundle:
    for path in sorted(dist.rglob("*")):
        if path.is_file() and not path.name.endswith(".map"):
            bundle.write(path, path.relative_to(dist))
    bundle.write(root / "LICENSE", "LICENSE")
print(archive)
