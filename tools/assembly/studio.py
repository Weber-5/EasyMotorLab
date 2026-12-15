"""Rebuild the studio in a temporary Vite site. Compare both render paths before reviewing a new asset."""

import argparse
import base64
import hashlib
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "apps" / "workbench"
ASSET = APP / "src" / "assembly" / "studio.pmrem.z"
KINDS = ("sm", "im", "round", "dc", "transformer")

# Keep the production output and its release gates untouched. Only the test fixture
# changes between the two variants, by simulating an unavailable inline payload.
BUILD = """
import {build} from 'vite'
for (const mode of ['live','embedded']) {
  const options={configFile:false,logLevel:'error',publicDir:false,
    build:{target:'es2022',emptyOutDir:false,outDir:process.argv[1],
      rollupOptions:{input:'tests/assembly-studio.ts',output:{entryFileNames:mode+'.js'}}}}
  if (mode==='live') options.plugins=[{name:'no-texture',enforce:'pre',load(id){
    if(id.includes('studio.pmrem.z?'))return 'export default ""'
  }}]
  await build(options)
}
"""


class StaticHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(site, write):
    run(["node", "--input-type=module", "-e", BUILD, str(site)], cwd=APP, check=True)
    for mode in ("live", "embedded"):
        (site / (mode + ".html")).write_text(
            f'<!doctype html><script type="module" src="./{mode}.js"></script>',
            encoding="utf8",
        )
    with ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(StaticHandler, directory=str(site))
    ) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(
                    headless=True, args=["--enable-gpu", "--use-angle=d3d11"]
                )
                page = browser.new_page(device_scale_factor=1)
                requests = []
                page.on("request", lambda request: requests.append(request.url))
                results = {}
                for mode in ("live", "embedded"):
                    page.goto(f"http://127.0.0.1:{server.server_port}/{mode}.html")
                    meta = page.evaluate("bake()")
                    packed = base64.b64decode(meta.pop("base64"))
                    if hashlib.sha256(packed).hexdigest() != meta["sha256"]:
                        raise ValueError("Readback hash mismatch")
                    print(mode, meta)
                    if write:
                        if meta["width"] != 336 or meta["height"] != 256:
                            raise ValueError(
                                "Review the new Three.js packing before replacing this asset"
                            )
                        ASSET.write_bytes(packed)
                        print(
                            "Baked",
                            ASSET.name,
                            "Run again without --write and review the release manifest.",
                        )
                        break
                    if meta["cached"] != (mode == "embedded"):
                        raise ValueError(
                            "Test did not use both embedded and on-device paths"
                        )
                    if packed != ASSET.read_bytes():
                        print(
                            "The local GPU bake differs from the locked asset. Checking the rendered frames."
                        )
                    results[mode] = {
                        kind: page.evaluate("k=>frame(k)", kind) for kind in KINDS
                    }
                browser.close()
                if any("pmrem.z" in url for url in requests):
                    raise ValueError("Unexpected texture request")
                if not write:
                    for kind in KINDS:
                        if results["live"][kind] != results["embedded"][kind]:
                            raise ValueError(
                                f"Inspect the rendered frame or pick for {kind}: {results}"
                            )
                    print(json.dumps(results["embedded"], indent=2))
                    print(
                        "Verified all ten full-frame RGBA hashes, selected parts and label anchors."
                    )
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--write",
        action="store_true",
        help="replace the canonical PMREM with the local bake",
    )
    args = parser.parse_args()
    (ROOT / ".local").mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="assembly-studio-", dir=ROOT / ".local") as tmp:
        check(Path(tmp), args.write)
