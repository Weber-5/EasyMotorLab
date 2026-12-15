"""User-initiated classroom measurements across fixed-condition groups and project reload."""

import json
from argparse import ArgumentParser
from functools import partial
from math import isclose
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from workbench_support import OUT, button, launch, observe, screen, served, tab
from workbench_ui import choose, commit, download, export_pair, param

# Actual hand-entered values. None of these arrays is a product data source.
trials = {
    "dc": ("voltage", [220, 198], "load", [3.75, 8.125]),
    "im": ("voltage", [380, 360], "load", [3.75, 8.125]),
    "sm": ("load", [10, 7.5], "field", [1.1, 1.375]),
    "round": ("load", [10, 7.5], "field", [1.1, 1.375]),
    "transformer": ("supply", ["hv", "lv"], "voltage", [74, 105]),
}


def read_value(page, key):
    value = param(page, key).input_value()
    return value if key == "supply" else float(value)


def fill(page, key, value):
    item = param(page, key)
    if isinstance(value, str):
        item.select_option(value)
    else:
        item.fill(str(value))
        item.press("Tab")


def take_points(page, kind):
    choose(page, kind)
    tab(page, "lab")
    fixed, levels, variable, points = trials[kind]
    count = 0
    for index, level in enumerate(levels):
        if index:
            button(page, "结束").click()
            button(page, "重新配置").click()
            fill(page, fixed, level)
        else:
            assert read_value(page, fixed) == level
        fill(page, variable, points[0])
        commit(page)
        if kind == "transformer":
            expect(page.locator(".conditions")).to_contain_text(
                ["高压 H1/H2", "低压 X1/X2"][index]
            )
            if not index:
                button(page, "仪表与任务").click()
            expect(page.get_by_label("一次电压量程", exact=True)).to_have_value(
                ["330", "165"][index]
            )
            expect(page.locator(".config")).to_contain_text("VA")
        page.get_by_label("趋势预测", exact=True).fill("测量组 " + str(index + 1))
        button(page, "检查实验").click()
        button(page, "启动实验").click()
        for i, x in enumerate(points):
            if i:
                fill(page, variable, x)
                commit(page)
            expect(param(page, fixed)).to_be_disabled()
            button(page, "记录数据").press("Enter")
            count += 1
            expect(button(page, "回看测点 " + str(count))).to_have_count(1)
        expect(page.locator(".plot footer > div")).to_have_count(index + 1)
    expect(page.locator(".plot .point")).to_have_count(4)
    expect(page.locator(".plot polyline")).to_have_count(2)
    if kind == "transformer":
        page.get_by_label("曲线纵轴", exact=True).select_option("power")
    screen(page, "two-groups-" + kind)
    # Keyboard on the curve, pointer in the table. Current control remains untouched.
    page.locator(".plot .point").first.press("Enter")
    expect(page.locator(".evidence")).to_contain_text("回看 #1")
    assert read_value(page, fixed) == levels[0]
    assert read_value(page, variable) == points[0]
    tab(page, "electrical")
    assert read_value(page, fixed) == levels[0]
    expect(button(page, "计算稳态")).to_be_disabled()
    button(page, "退出回看").click()
    tab(page, "lab")
    assert read_value(page, fixed) == levels[1]
    assert read_value(page, variable) == points[1]


def check_report(kind, report):
    fixed, levels, variable, points = trials[kind]
    records = report["records"]
    assert [row["group"] for row in records] == [1, 1, 2, 2]
    assert [row["input"]["params"][fixed] for row in records] == [levels[0]] * 2 + [
        levels[1]
    ] * 2
    assert [row["input"]["params"][variable] for row in records] == points * 2
    assert all(row["valid"] for row in records)
    for start in (0, 2):
        a, b = (records[i]["values"] for i in [start, start + 1])
        if kind in ("dc", "im"):
            assert a["speed"] > b["speed"]
            if kind == "dc":
                assert a["current"] < b["current"]
            else:
                assert (
                    a["slip"] < b["slip"] and a["rotorFrequency"] < b["rotorFrequency"]
                )
        elif kind == "transformer":
            ratio = points[1] / points[0]
            assert isclose(b["current"] / a["current"], ratio, rel_tol=1e-9)
            assert isclose(b["power"] / a["power"], ratio**2, rel_tol=1e-9)
        else:
            assert a["speed"] == b["speed"]
            assert a["reactive"] > b["reactive"]
    if kind == "transformer":
        assert records[0]["ranges"]["voltage"] == 330
        assert records[2]["ranges"]["voltage"] == 165
        a, b = [row["values"] for row in (records[0], records[2])]
        assert isclose(a["ratio"] * b["ratio"], 1)
        for key in ["estimatedRfe", "estimatedXm"]:
            assert isclose(a[key] / b[key], a["ratio"] ** 2, rel_tol=1e-7)
    return [
        {
            "group": row["group"],
            "setting": row["input"]["params"][fixed],
            "variable": row["input"]["params"][variable],
            "readings": {
                k: v
                for k, v in row["values"].items()
                if k
                in [
                    "speed",
                    "current",
                    "pf",
                    "shaftPower",
                    "slip",
                    "power",
                    "reactive",
                    "estimatedRfe",
                    "estimatedXm",
                ]
            },
        }
        for row in records
    ]


def verify_reopen(page, kind, file):
    fixed, levels, variable, points = trials[kind]
    page.locator('input[accept=".emlab"]').set_input_files(file)
    button(page, "确认打开").click()
    expect(page.locator(".plot footer > div")).to_have_count(2)
    for n in [2, 3]:
        index = (n - 1) // 2
        button(page, "回看测点 " + str(n)).click()
        assert read_value(page, fixed) == levels[index]
        assert read_value(page, variable) == points[(n - 1) % 2]
        if kind == "transformer":
            button(page, "仪表与任务").click()
            expect(page.get_by_label("一次电压量程", exact=True)).to_have_value(
                ["330", "165"][index]
            )
            expect(page.locator(".config")).to_contain_text(
                ["高压侧 H1 / H2", "低压侧 X1 / X2"][index]
            )
            button(page, "返回实验台").click()
        button(page, "查看电路").click()
        assert read_value(page, fixed) == levels[index]
        button(page, "退出回看").click()
        tab(page, "lab")
        assert read_value(page, fixed) == levels[1]
    expect(button(page, "检查实验")).to_be_enabled()


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--kind", choices=trials)
    args = parser.parse_args()
    folder = OUT / ("groups-" + uuid4().hex[:10])
    folder.mkdir()
    print("Evidence", folder, flush=True)
    output = {}
    with served() as base, sync_playwright() as p:
        browser = launch(p, True)
        for kind in [args.kind] if args.kind else trials:
            errors = []
            output[kind] = {"errors": errors}

            def window(errors=errors):
                page = browser.new_page(viewport={"width": 1366, "height": 768})
                observe(page, errors)
                page.set_default_timeout(4000)
                page.goto(base, wait_until="networkidle")
                return page

            page = window()
            try:
                take_points(page, kind)
                report = export_pair(page, partial(download, page, folder), kind)
                output[kind]["results"] = check_report(kind, report)
                file = download(page, folder, button(page, "保存项目"), kind + ".emlab")
                page.close()
                page = window()
                verify_reopen(page, kind, file)
                output[kind]["reopened"] = True
            except Exception as exc:  # noqa: BLE001 - persist diagnostics for every independent device
                import traceback

                traceback.print_exc()
                errors.append(str(exc).splitlines()[0] if str(exc) else "assertion")
                if not page.is_closed():
                    screen(page, "two-groups-" + kind + "-failed")
                    (folder / (kind + "-failed.txt")).write_text(
                        page.locator("body").inner_text(), encoding="utf8"
                    )
            finally:
                page.close()
                (folder / "summary.json").write_text(
                    json.dumps(output, ensure_ascii=False, indent=2), encoding="utf8"
                )
                print(kind, errors or "passed", flush=True)
        browser.close()
    if any(row["errors"] for row in output.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
