"""Exercise actual assembly input surfaces in two renderer modes.
See docs/assembly.md for the local server and command line.
"""
from argparse import ArgumentParser
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from time import monotonic
import json
import subprocess
import sys

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "output" / "assembly-check" / "verified"
CASES = {
    "dc": "rotor.armature",
    "im": "rotor.cage",
    "sm": "rotor.field",
    "round": "rotor.field",
    "transformer": "winding.lv",
}


@contextmanager
def test_page(url):
    if url:
        yield url
        return
    # Freeze the tested code. A dev server hot reload must not reset a test session.
    bundle = ROOT / "output" / "assembly-check" / "bundle"
    build = """import {build} from 'vite'
await build({build:{outDir:'../../output/assembly-check/bundle',emptyOutDir:false,
rollupOptions:{input:'tests/assembly-preview.html'}}})"""
    subprocess.run(["node", "--input-type=module", "-e", build], cwd=ROOT / "apps/workbench", check=True)
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(bundle))) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/tests/assembly-preview.html"
        finally:
            server.shutdown()
            thread.join()

# Use the same DOM controls as the pointer paths. Wait a frame for each state,
# then independently verify the final state and position via the node tests.
EXERCISE = """
async ([id, rounds]) => {
  const wait = () => new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  const click = selector => {
    const button=document.querySelector(selector)
    if(!button || button.disabled) throw Error(selector)
    button.click()
  }
  const action = text => {
    const button = [...document.querySelectorAll('.actions button')].find(b=>b.innerText===text)
    if (!button) throw Error('missing '+text)
    button.click()
  }
  const input = (selector,n) => {
    const element=document.querySelector(selector)
    element.value=String(n)
    element.dispatchEvent(new Event('input',{bubbles:true}))
  }
  for(let i=0;i<rounds;i++) {
    click('[data-part="'+id+'"]')
    await wait()
    if (!document.querySelector('.current') || !document.querySelector('.leader')) throw Error('anchor')
    action('隔离')
    input('.explode input',.25+.05*i)
    await wait()
    click('[aria-label="剖切"]')
    await wait()
    input('.slice input',i-5)
    await wait()
    click('[aria-label="关闭剖切"]')
    action('还原')
    await wait()
    action('隐藏')
    await wait()
    if (!document.querySelector('.row.current.muted')) throw Error('visibility')
    click('[data-part="'+id+'"]')
    await wait()
    if(!document.querySelector('.hint').innerText.includes('临时显现'))throw Error('temporary')
    click('.hint button')
    await wait()
    if(!document.querySelector('.row.current.muted'))throw Error('restoration')
    click('.reset')
    await wait()
    const reset=document.querySelector('canvas').dataset.explode==="0" &&
      !document.querySelector('.row.muted, .slice, .failure')
    if(!reset) throw Error('reset')
  }
  return document.querySelector('.row.current [data-part]').dataset.part
}
"""


def run_case(page, base, kind, mode, rounds):
    target = CASES[kind]
    plain = mode == "ortho"
    page.set_viewport_size({"width": 1366 if plain else 1920, "height": 768 if plain else 1080})
    page.goto(base + "?kind=" + kind + ("&ortho" if plain else ""), wait_until="networkidle")
    canvas = page.locator("canvas[data-ready=true]")
    expect(canvas).to_have_attribute("data-mode", mode)
    expect(page.locator(".failure")).to_have_count(0)
    page.screenshot(path=OUT / f"{kind}-{mode}.png")
    # Keyboard only, including a round trip through an actual unmount and remount.
    page.locator(f'[data-part="{target}"]').focus()
    page.keyboard.press("Enter")
    expect(page.locator(".leader span")).to_be_visible()
    canvas.focus()
    for key in ["ArrowLeft", "ArrowUp", "=", "[", "Home", "]"]:
        page.keyboard.press(key)
    before = canvas.get_attribute("data-explode")
    page.get_by_role("button", name="查看电气解释", exact=True).press("Enter")
    page.get_by_role("button", name="返回三维视图", exact=True).press("Enter")
    expect(canvas).to_have_attribute("data-explode", before)
    expect(page.locator(".current [data-part]")).to_have_attribute("data-part", target)
    if kind == "dc":
        page.get_by_role("button", name="追踪线圈 C1").click()
        expect(page.locator(".hint")).to_contain_text("换向片")
        page.locator(".hint button").click()
    page.locator(".reset").click()
    assert page.evaluate(EXERCISE, [target, rounds]) == target
    # Pick a real visible surface, then check the list that owns it.
    page.get_by_role("button", name="清除选择", exact=True).click()
    box = canvas.bounding_box()
    canvas.click(position={"x": box["width"] * .43, "y": box["height"] * .46})
    expect(page.locator(".row.current")).to_have_count(1)
    part = page.locator(".current [data-part]").get_attribute("data-part")
    if not plain and kind == "sm":
        canvas.evaluate("c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
        expect(canvas).to_have_attribute("data-mode", "ortho")
        expect(page.locator(".current [data-part]")).to_have_attribute("data-part", part)
    if plain and kind == "transformer":
        page.locator("#mode").click()
        expect(canvas).to_have_attribute("data-mode","webgl")
        expect(page.locator(".current [data-part]")).to_have_attribute("data-part", part)
    return part


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Use a running preview instead of the private static test build")
    parser.add_argument("--rounds", type=int, default=10)
    parser.add_argument("--kind", choices=CASES)
    parser.add_argument("--mode", choices=["webgl", "ortho"])
    args = parser.parse_args()
    if args.rounds<1:
        parser.error("rounds must be positive")
    OUT.mkdir(parents=True, exist_ok=True)
    results = []
    with test_page(args.base) as base, sync_playwright() as p:
        graphics = ["--enable-gpu", "--use-angle=d3d11"] if sys.platform == "win32" else ["--enable-unsafe-swiftshader"]
        browser = p.chromium.launch(headless=True, args=graphics)
        for mode in ([args.mode] if args.mode else ["ortho", "webgl"]):
            for kind in ([args.kind] if args.kind else CASES):
                page = browser.new_page()
                errors = []
                page.on("pageerror", lambda exc: errors.append(str(exc)))
                start = monotonic()
                record = dict(kind=kind, mode=mode, rounds=args.rounds, errors=errors)
                try:
                    record["picked"] = run_case(page, base, kind, mode, args.rounds)
                except Exception as exc:
                    errors.append(str(exc))
                    page.screenshot(path=OUT / f"{kind}-{mode}-failure.png")
                finally:
                    page.close()
                record["elapsed_s"] = round(monotonic()-start,2)
                print(record, flush=True)
                results.append(record)
                suffix = "-".join(x for x in [args.kind, args.mode, "checks"] if x)
                (OUT / (suffix+".json")).write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf8")
        browser.close()
    if any(item["errors"] for item in results):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
