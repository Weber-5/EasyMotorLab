"""AT-01/02/03/07/08 keyboard-only user journeys and small-screen geometry."""

import json
import re
from argparse import ArgumentParser
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from workbench_support import OUT, button, launch, observe, painted, screen, served, tab
from workbench_ui import choose, key

PROBE = """() => {
  const stage=document.querySelector('.stage').getBoundingClientRect()
  const side=document.querySelector('.inspector').getBoundingClientRect()
  const names=['.appbar','.workbench','.work-nav','.tabline','.context','.stage','.inspector',
    '.magnetics .bar','.magnetics .plot','.statusline','.laboratory .toolbar','.hero','.readings',
    '.electrical .workspace','.cards','.explode','.records header','.plot header','.actions','.detail']
  return {
    overlap:Math.max(0,stage.right-side.left)*Math.min(stage.height,side.height),
    stage:[Math.round(stage.width),Math.round(stage.height)],
    overflow:names.flatMap(s=>Array.from(document.querySelectorAll(s)).filter(e=>e.scrollWidth-e.clientWidth>3).map(e=>[s,e.scrollWidth-e.clientWidth]))
  }
}"""


def sizes(page, out, folder):
    choose(page, "sm")
    for view in ["assembly", "field", "electrical", "lab"]:
        tab(page, view)
        if view == "field":
            button(page, "计算磁场").click()
            expect(button(page, "原始序列")).to_be_visible()
        if view == "electrical":
            button(page, "计算稳态").click()
            expect(page.locator(".cards")).to_be_visible()
        if view == "lab":
            button(page, "检查实验").click()
            button(page, "启动实验").click()
            button(page, "记录数据").click()
            expect(page.locator(".point")).to_have_count(1)
        for width, height in [
            (820, 510),
            (860, 590),
            (1024, 640),
            (1100, 680),
            (1101, 720),
            (1280, 720),
            (1366, 768),
            (1920, 1080),
        ]:
            page.set_viewport_size({"width": width, "height": height})
            painted(page)
            size = page.evaluate(PROBE)
            out.append(dict(view=view, width=width, height=height, **size))
            if width in (820, 1024):
                screen(page, "access-" + str(width) + "-" + view)
            if width == 860:
                button(page, "折叠属性栏").press("Enter")
                expect(page.locator(".inspector")).to_be_hidden()
                painted(page)
                assert page.evaluate(PROBE)["stage"][0] > size["stage"][0]
                button(page, "展开属性栏").press("Enter")
                expect(page.locator(".inspector")).to_be_visible()
    bad = [x for x in out if x["overlap"] or x["overflow"]]
    assert not bad, bad


def focus(page, target, reverse=False, limit=140):
    """Use actual tab traversal. No element.focus(), click(), fill() or DOM state injection."""
    expect(target).to_have_count(1, timeout=4000)
    for _ in range(limit):
        if target.evaluate("e=>document.activeElement===e"):
            break
        page.keyboard.press("Shift+Tab" if reverse else "Tab")
    else:
        raise AssertionError("unreachable control " + str(target))
    painted(page)
    visible = target.evaluate("""e=>{
        const r=e.getBoundingClientRect()
        const center=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2)
        return [e===center||e.contains(center),getComputedStyle(e).outlineStyle,e.matches(':focus-visible')]
    }""")
    assert visible[0] and visible[2] and visible[1] not in ("none", "hidden"), (
        str(target),
        visible,
    )


def keys(page, out, folder, owner=None):
    move = page.keyboard.press

    def press(target, reverse=False, key="Enter"):
        focus(page, target, reverse)
        move(key)

    def named(title, reverse=False):
        press(button(page, title), reverse)

    press(page.locator('.library [data-device="' + key("sm") + '"]'))
    canvas = page.locator("canvas[data-ready=true]")
    expect(canvas).to_have_attribute("data-mode", "ortho")
    expect(page.locator(".tabs [aria-selected=true]")).to_be_focused()
    move("F1")
    expect(page.locator("dialog[open]")).to_be_visible()
    move("Escape")
    expect(page.locator(".tabs [aria-selected=true]")).to_be_focused()
    move("F6")
    expect(canvas).to_be_focused()
    for k in ["ArrowLeft", "ArrowUp", "Shift+ArrowRight", "=", "]", "Home"]:
        move(k)
    expect(canvas).to_have_attribute("data-explode", "0")
    move("F6")
    part = page.locator('[data-part="stator.armature.B"]')
    focus(page, part)
    expect(page.locator("[role=tooltip]")).to_contain_text("B 相")
    move("Enter")
    expect(part).to_have_attribute("aria-pressed", "true")
    move("F8")
    expect(page.locator(".inspector")).to_be_hidden()
    move("F8")
    expect(page.locator(".inspector")).to_be_visible()
    expect(part).to_have_attribute("aria-pressed", "true")
    move("Control+2")
    expect(page.locator(".probe select option:checked")).to_contain_text("B · 槽")
    named("位置扫描")
    named("开始扫描")
    expect(button(page, "播放")).to_be_visible()
    named("播放")
    named("暂停")
    named("下一帧")
    named("原始序列", True)
    expect(page.locator("dialog[open] tbody tr").first).to_be_visible()
    move("Escape")
    expect(button(page, "原始序列")).to_be_focused()
    move("Control+3")
    expect(page.locator(".tabs [aria-selected=true]")).to_be_focused()
    named("计算稳态")
    expect(page.locator(".cards")).to_be_visible()
    named("虚拟接线", True)
    press(page.get_by_role("button", name=re.compile("^断开 ")).first)
    expect(page.locator(".alerts")).to_be_visible()
    named("撤销接线", True)
    expect(page.locator(".wiring .ok")).to_be_visible()
    move("Control+4")
    expect(page.locator(".laboratory")).to_be_visible()
    focus(page, page.get_by_label("趋势预测", exact=True))
    page.keyboard.insert_text("预测电流变小")
    named("检查实验", True)
    named("启动实验")
    expect(button(page, "记录数据")).to_be_enabled()
    named("记录数据")
    expect(page.locator(".point")).to_have_count(1)
    field = page.locator("#input-field")
    focus(page, field)
    move("Control+a")
    page.keyboard.insert_text("-1")
    expect(field).to_have_attribute("aria-invalid", "true")
    expect(page.locator(".parameters .editor-error").first).to_be_visible()
    move("Control+a")
    page.keyboard.insert_text("1.31")
    move("Control+Enter")
    expect(button(page, "记录数据")).to_be_enabled()
    named("记录数据", True)
    press(page.locator(".plot .point").first, True)
    expect(button(page, "回看测点 1")).to_have_attribute("aria-pressed", "true")
    screen(page, "access-gray-review")
    press(page.locator(".context .restore"), True)
    expect(field).to_have_value("1.31")
    named("导出数据", True)
    named("JSON")

    def save(filename, operation):
        path = folder / filename
        if owner is not None:
            from desktop_support import native_save

            operation()
            return native_save(owner.pid, path)
        with page.expect_download() as event:
            operation()
        event.value.save_as(path)
        return path

    path = save("keyboard.json", lambda: named("导出 JSON"))
    data = json.loads(path.read_text("utf8"))
    assert [r["values"]["field"] for r in data["records"]] == [1.2, 1.31]
    move("Escape")
    save("keyboard.emlab", lambda: move("Control+s"))
    expect(page.locator(".unsaved")).to_have_count(0)
    out.append(
        {"machine": key("sm"), "records": 2, "software": True, "monochrome": True}
    )


def contrast(page, out, folder):
    """Winding direction and measurement quality must remain explicit without color."""
    choose(page, "im")
    tab(page, "field")
    page.locator(".phase-key summary").press("Enter", timeout=1800)
    rows = page.locator(".phase-key .side")
    expect(rows).to_have_count(36)
    for phase in ("A", "B", "C"):
        names = rows.filter(has_text=phase + " 相").all_inner_texts()
        assert len(names) == 12 and all("层" in s and "匝" in s for s in names)
        assert any("+z" in s for s in names) and any("−z" in s for s in names)
    rows.filter(has_text="C 相").first.press("Enter")
    expect(page.locator(".probe select option:checked")).to_contain_text("C · 槽")
    screen(page, "access-gray-phases")
    tab(page, "lab")
    button(page, "仪表与任务").click()
    page.get_by_label("定子线电流量程", exact=True).fill("0.001")
    button(page, "检查实验").click()
    button(page, "启动实验").click()
    button(page, "保存异常尝试").click()
    button(page, "重置").click()
    button(page, "保留记录并重置").click()
    button(page, "仪表与任务").click()
    button(page, "采用本侧建议量程").click()
    button(page, "检查实验").click()
    button(page, "启动实验").click()
    button(page, "记录数据").click()
    expect(button(page, "回看测点 1")).to_contain_text("◇")
    expect(button(page, "回看测点 2")).to_contain_text("●")
    expect(page.locator(".plot .point").first).to_have_attribute(
        "aria-label", re.compile("超量程")
    )
    expect(page.locator(".plot .point").first.locator("path")).to_have_count(1)
    expect(page.locator(".plot .point").last.locator("circle")).to_have_count(2)
    page.locator(".readings button").first.press("Enter")
    expect(page.locator(".related")).to_contain_text("轴端转矩")
    screen(page, "access-gray-quality")
    button(page, "定位部件").click()
    expect(page.locator(".current .part")).to_have_attribute("data-part", "rotor.shaft")
    out.append(
        {"phases": 3, "sides": 36, "invalid": 1, "valid": 1, "quantityToShaft": True}
    )


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--only", choices=["sizes", "keys", "contrast"])
    parser.add_argument(
        "--exe", type=Path, help="Exercise the keyboard flow in the release window"
    )
    args = parser.parse_args()
    folder = OUT / ("access-" + uuid4().hex[:10])
    folder.mkdir()
    print("Evidence", folder, flush=True)
    summary = {}
    if args.exe:
        from desktop_support import desktop
        from workbench_support import ROOT

        exe = args.exe.resolve(strict=True)
        assert exe.is_relative_to(ROOT) and exe.name == "EasyMotorLab.exe"
        out, errors = [], []
        with (
            sync_playwright() as p,
            desktop(p, exe, folder / "profile", errors, True) as (proc, ctx, page),
        ):
            ctx.set_offline(True)
            session = ctx.new_cdp_session(page)
            session.send(
                "Emulation.setDeviceMetricsOverride",
                {"width": 1366, "height": 768, "deviceScaleFactor": 1, "mobile": False},
            )
            page.add_style_tag(content="html { filter: grayscale(100%) }")
            try:
                keys(page, out, folder, proc)
                assert not errors, errors
            except Exception:
                screen(page, "access-native-failed")
                print(
                    "focus",
                    page.evaluate("document.activeElement?.outerHTML.slice(0,250)"),
                )
                raise
            summary["windows"] = {
                "observations": out,
                "errors": errors,
                "webview2": ctx.browser.version,
            }
        (folder / "summary.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf8"
        )
        print("Windows keyboard flow passed")
        return
    with served() as url, sync_playwright() as p:
        browser = launch(p, True)
        for case in [sizes, keys, contrast]:
            if args.only and case.__name__ != args.only:
                continue
            out, errors = [], []
            summary[case.__name__] = {"observations": out, "errors": errors}
            page = browser.new_page(
                viewport={"width": 1366, "height": 768}, reduced_motion="reduce"
            )
            observe(page, errors)
            page.set_default_timeout(5000)
            try:
                page.goto(url, wait_until="networkidle")
                if case in (keys, contrast):
                    page.add_style_tag(content="html { filter: grayscale(100%) }")
                case(page, out, folder)
            except Exception as e:  # noqa: BLE001 - preserve the independent layout and keyboard diagnostics
                import traceback

                traceback.print_exc()
                errors.append(str(e).splitlines()[0] if str(e) else "assertion failure")
                screen(page, "access-" + case.__name__ + "-failed")
                print(
                    "focus",
                    page.evaluate("document.activeElement?.outerHTML.slice(0,250)"),
                )
            finally:
                page.close()
                (folder / "summary.json").write_text(
                    json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf8"
                )
                print(case.__name__, "failed" if errors else "passed", flush=True)
        browser.close()
    if any(row["errors"] for row in summary.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
