"""Exercise closes, cancelled saves and interrupted atomic replacements in a private Windows window."""

import json
import subprocess
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from time import monotonic, sleep
from uuid import uuid4
from zipfile import ZipFile

from desktop_support import (
    desktop,
    native_save,
    request_close,
    save_panel,
    submit_test_path,
    user,
    windows,
)
from playwright.sync_api import expect, sync_playwright
from workbench_support import OUT, ROOT, button, screen, tab
from workbench_ui import choose, param


def cancel_dialog(pid):
    panel, _, _ = save_panel(pid)
    user.PostMessageW(panel, 0x0010, 0, 0)


def overwrite_button(owner, handle, name):
    children = windows(owner, handle)
    yes, no = (user.GetDlgItem(handle, key) for key in (6, 7))
    if yes and no and any(name in title for _, _, title, _, _ in children):
        return yes
    if not any(cls == "DirectUIHWND" and shown for _, cls, _, _, shown in children):
        return None
    result = subprocess.run(
        [
            "powershell.exe",
            "-NoProfile",
            "-NonInteractive",
            "-File",
            str(ROOT / "tests/confirm_test_target.ps1"),
            str(handle),
            str(owner),
            name,
        ],
        capture_output=True,
        check=True,
        timeout=10,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    confirmed = int(result.stdout.strip())
    if not any(
        h == confirmed and cls == "Button" and shown
        for h, cls, _, _, shown in windows(owner, handle)
    ):
        raise RuntimeError("Overwrite confirmation no longer owned by the test window")
    return confirmed


def try_locked_copy(proc, path):
    """Test only our new disposable file, never an existing project or arbitrary path."""
    path = path.resolve()
    assert path.parent.parent == OUT.resolve()
    assert path.parent.name.startswith("files-") and path.name in [
        "locked.emlab",
        "locked.csv",
    ]
    original = b"untouched-control"
    with path.open("xb") as f:
        f.write(original)
    panel, edit, ok = save_panel(proc.pid)
    with path.open("rb"):
        submit_test_path(edit, ok, path)
        deadline = monotonic() + 16
        confirmed = False
        while monotonic() < deadline:
            visible = [
                h
                for h, cls, _, _, shown in windows(proc.pid)
                if cls == "#32770" and shown
            ]
            if panel not in visible:
                break
            for h in visible:
                if h == panel or confirmed:
                    continue
                yes = overwrite_button(proc.pid, h, path.name)
                if yes:
                    user.PostMessageW(yes, 0x00F5, 0, 0)
                    confirmed = True
            sleep(0.06)
        else:
            controls = [
                [
                    (cls, idx, path.name in title)
                    for _, cls, title, idx, shown in windows(proc.pid, h)
                    if shown and cls in ["Static", "Button", "DirectUIHWND"]
                ]
                for h in visible
            ]
            raise RuntimeError(
                f"The test file overwrite prompt did not close ({confirmed}, {controls})"
            )
        # Keep the file locked until the caller receives the application-level result.
        yield
    assert path.read_bytes() == original


def check_files(p, exe, folder, summary):
    errors = []
    with desktop(p, exe, folder / "one", errors) as (proc, ctx, page):
        ctx.set_offline(True)
        choose(page, "im")
        expect(page.locator(".unsaved")).to_have_count(0)
        tab(page, "lab")
        page.get_by_label("趋势预测", exact=True).fill("增加负载，转差率上升。")
        expect(page.locator(".unsaved")).to_have_count(1)
        request_close(proc)
        expect(button(page, "保存并退出")).to_be_enabled()
        screen(page, "windows-exit")
        button(page, "返回工作台").press("Enter")
        expect(page.get_by_label("趋势预测", exact=True)).to_have_value(
            "增加负载，转差率上升。"
        )
        button(page, "检查实验").click()
        button(page, "启动实验").click()
        button(page, "记录数据").click()
        expect(button(page, "回看测点 1")).to_be_visible()
        button(page, "导出数据").click()
        button(page, "导出 CSV").click()
        cancel_dialog(proc.pid)
        expect(page.locator(".report")).to_contain_text("已取消保存")
        button(page, "导出 CSV").click()
        for _ in try_locked_copy(proc, folder / "locked.csv"):
            expect(page.locator(".report")).to_contain_text("可重试")
            screen(page, "windows-export-retry")
        button(page, "导出 CSV").click()
        csv = native_save(proc.pid, folder / "retry.csv")
        assert len(csv.read_text("utf-8-sig").splitlines()) >= 2
        summary["export"] = ["cancel", "target locked", "previous file intact", "retry"]
        button(page, "关闭").click()
        param(page, "load").fill("6.123")
        page.keyboard.press("Control+w")
        expect(button(page, "保存并退出")).to_be_enabled()
        button(page, "保存并退出").click()
        cancel_dialog(proc.pid)
        expect(button(page, "保存并退出")).to_be_enabled()
        assert proc.poll() is None
        button(page, "保存并退出").click()
        for _ in try_locked_copy(proc, folder / "locked.emlab"):
            expect(page.locator("dialog[open] [role=alert]")).to_contain_text("IO-")
            screen(page, "windows-project-retry")
        assert proc.poll() is None
        button(page, "保存并退出").click()
        saved = native_save(proc.pid, folder / "retry.emlab")
        proc.wait(timeout=8)
        assert proc.returncode == 0
        with ZipFile(saved) as z:
            data = json.loads(z.read("project.json"))["data"]
            d = data["sessions"][data["active"]]
            assert d["c"]["draft"]["params"]["load"] == 6.123
            assert len(d["lab"]["records"]) == 1
        summary["project"] = [
            "cancel close",
            "cancel save",
            "target locked",
            "previous file intact",
            "retry",
            "normal exit",
        ]
    with desktop(p, exe, folder / "two", errors, True) as (proc, ctx, page):
        ctx.set_offline(True)
        page.locator('input[accept=".emlab"]').set_input_files(saved)
        button(page, "确认打开").click()
        expect(button(page, "回看测点 1")).to_be_visible()
        assert param(page, "load").input_value() == "6.123"
        expect(page.locator(".unsaved")).to_have_count(0)
        request_close(proc)
        proc.wait(timeout=6)
        assert proc.returncode == 0
        summary["reopen"] = ["observation", "draft", "no repeated prompt"]
    with desktop(p, exe, folder / "three", errors, True) as (proc, ctx, page):
        ctx.set_offline(True)
        choose(page, "sm")
        tab(page, "field")
        button(page, "位置扫描").click()
        page.get_by_label("终角", exact=True).fill("120")
        page.get_by_label("机械角步长", exact=True).fill("3")
        button(page, "开始扫描").click()
        expect(button(page, "取消")).to_be_visible()
        request_close(proc)
        expect(button(page, "保存并退出")).to_be_disabled()
        expect(button(page, "不保存并退出")).to_be_visible()
        # The context exits through the owned Windows close request and explicit discard action.
    assert proc.returncode == 0
    summary["closingDuringScan"] = True
    assert not errors, errors


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument(
        "--exe",
        type=Path,
        default=ROOT / "apps/workbench/src-tauri/target/release/EasyMotorLab.exe",
    )
    exe = parser.parse_args().exe.resolve(strict=True)
    assert exe.is_relative_to(ROOT) and exe.name == "EasyMotorLab.exe"
    folder = OUT / ("files-" + uuid4().hex[:10])
    folder.mkdir()
    print("Evidence", folder, flush=True)
    summary = {"binarySHA256": sha256(exe.read_bytes()).hexdigest(), "status": "failed"}
    try:
        with sync_playwright() as engine:
            check_files(engine, exe, folder, summary)
        summary["status"] = "pass"
    finally:
        (folder / "checks.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf8"
        )
        print(summary, flush=True)


if __name__ == "__main__":
    main()
