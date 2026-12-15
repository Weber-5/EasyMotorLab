"""Drive the packaged web assets using a temporary loopback test server or an installed window."""
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "apps/workbench/dist"
OUT = ROOT / "output/acceptance"
OUT.mkdir(exist_ok=True, parents=True)

class QuietServer(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *args):
        pass

class AssetServer(ThreadingHTTPServer):
    # Chromium reopens connections in bursts on fresh-context navigations.
    request_queue_size = 128

@contextmanager
def served(directory=DIST):
    if not (directory / "index.html").is_file():
        raise RuntimeError("Build the application first")
    with AssetServer(("127.0.0.1", 0), partial(QuietServer,directory=str(directory))) as service:
        thread = Thread(target=service.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{service.server_port}"
        finally:
            service.shutdown()
            thread.join()

def launch(playwright, software=False):
    args = ["--disable-webgl"] if software else ["--enable-gpu","--use-angle=d3d11"]
    return playwright.chromium.launch(headless=True,args=args)

def observe(page,errors):
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type=="error" else None)
    page.set_default_timeout(10000)

def painted(page):
    page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())) )")

def screen(page,name):
    painted(page)
    page.screenshot(path=OUT / (name+".png"),animations="disabled")

def button(page,label):
    return page.get_by_role("button",name=label,exact=True)

def tab(page,name):
    page.locator(f'[data-view="{name}"]').click()
    page.locator(".stage").wait_for()
    painted(page)

def enter(page,key):
    page.locator(f'.library [data-device="{key}"]').click()
    page.locator('.stage canvas').wait_for()
    page.locator('[data-part]').first.wait_for()
    painted(page)
