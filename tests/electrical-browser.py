"""Smoke-check the electrical view against an already running local Vite server."""
from argparse import ArgumentParser
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright


def exercise(browser, origin):
    page = browser.new_page(viewport={"width": 900, "height": 590})
    page.set_default_timeout(8000)
    failures = []
    page.on("pageerror", lambda error: failures.append(str(error)))
    page.on("console", lambda msg: failures.append(msg.text) if msg.type == "error" else None)

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def load(query, *, scroll=False):
        page.goto(origin + "/tests/electrical-preview.html?kind=" + query)
        page.wait_for_selector(".workspace")
        w, sw, h, sh = page.locator(".electrical").evaluate(
            "(el) => [el.clientWidth,el.scrollWidth,el.clientHeight,el.scrollHeight]"
        )
        assert w == sw and (scroll or h == sh), (query, w, sw, h, sh)

    for case in ("sm&field=0.8", "round", "transformer", "im", "dc&excitation=shunt"):
        load(case)
        symbol = page.locator("g.symbol").first
        symbol.press("Enter")
        assert "chosen" in symbol.get_attribute("class")
        if case.startswith("dc"):
            assert not page.locator(".phasors").count()
            assert not page.get_by_text("三相相序").count()
        else:
            ref = page.get_by_label("相量参考轴")
            assert ref.locator("option").count() > 1
            ref.select_option(index=1)
            pattern = page.locator(".plot pattern")
            before = pattern.get_attribute("patternTransform")
            page.get_by_title("逐段构造，末步后重新开始").click()
            assert before == pattern.get_attribute("patternTransform")
            assert page.locator(".plot polygon").count() == 1
            button("放大选中相量").click()
            button("恢复全部相量").click()
            if case != "transformer":
                button("三相相序").click()
                assert page.locator(".plot polygon").count() == 6
                page.get_by_label("线量与相量").select_option("line")
                assert "UAB" in page.locator(".chips").inner_text()
                button("运行相量").click()
            if case == "im":
                button("合并转子电阻").click()
                button("分解功率").click()
            button("功率流").click()
            assert page.locator(".balance .power").count() > 1
        button("全部读数").click()
        assert page.locator(".data tbody tr").count() > 12
        print("PASS", case)

    page.set_viewport_size({"width": 760, "height": 470})
    for case in ("sm&field=1.6", "transformer&supply=lv&voltage=110&secondary=loaded",
                 "im&given=speed&speed=1500", "dc", "round&sequence=ACB&connection=D"):
        load(case, scroll=True)
        if case.startswith("round"):
            button("三相相序").click()
            assert "IAB" in page.locator(".chips").inner_text()
        if case.startswith("im"):
            assert "开路" in page.locator(".chips").inner_text()
            button("I₂′").click()
            assert "无相角" in page.locator(".inspect").inner_text()
        print("PASS narrow", case)
    page.set_viewport_size({"width": 1430, "height": 860})
    load("sm")
    assert not failures, failures


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("origin", nargs="?", default="http://127.0.0.1:5173")
    url = parser.parse_args().origin.rstrip("/")
    if urlparse(url).hostname not in {"localhost", "127.0.0.1", "::1"}:
        parser.error("Provide a local Vite origin.")
    with sync_playwright() as automation:
        chromium = automation.chromium.launch()
        try:
            exercise(chromium, url)
        finally:
            chromium.close()
