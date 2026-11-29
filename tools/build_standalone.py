#!/usr/bin/env python3
"""Inline every engine/*.js script into a single self-contained HTML file.

Usage (from retro-source-vault/):
    python3 tools/build_standalone.py
Output:
    enhanced-game.standalone.html  (the renderer and UI in one file; WADs are still loaded from wads/ or the file picker)
"""
import pathlib
import re

root = pathlib.Path(__file__).resolve().parent.parent
src = (root / "enhanced-game.html").read_text(encoding="utf-8")


def inline(match: "re.Match[str]") -> str:
    path = root / match.group(1)
    code = path.read_text(encoding="utf-8").replace("</script>", "<\\/script>")
    return f"<script>/* {match.group(1)} */\n{code}\n</script>"


out = re.sub(r'<script src="(engine/[^"]+\.js)"></script>', inline, src)
assert 'src="engine/' not in out, "some scripts were not inlined"
dst = root / "enhanced-game.standalone.html"
dst.write_text(out, encoding="utf-8")
print(f"wrote {dst} ({dst.stat().st_size / 1024:.0f} KB)")
