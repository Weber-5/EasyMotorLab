"""Windows only. Attach Playwright to the application's own private WebView2 test instance."""
import ctypes
from ctypes import wintypes as w
from contextlib import contextmanager
import os
from pathlib import Path
import socket
import subprocess
from time import monotonic, sleep
import urllib.request
from playwright.sync_api import Error as PlaywrightError

from workbench_support import ROOT, OUT, observe

user = ctypes.WinDLL("user32",use_last_error=True)
ENUM = ctypes.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
user.GetWindowThreadProcessId.argtypes=[w.HWND,ctypes.POINTER(w.DWORD)]
user.GetClassNameW.argtypes=[w.HWND,w.LPWSTR,ctypes.c_int]
user.GetWindowTextW.argtypes=[w.HWND,w.LPWSTR,ctypes.c_int]
user.GetDlgCtrlID.argtypes=[w.HWND]
user.IsWindowVisible.argtypes=[w.HWND]
user.GetDlgItem.argtypes=[w.HWND,ctypes.c_int]
user.GetDlgItem.restype=w.HWND
user.PostMessageW.argtypes=[w.HWND,w.UINT,w.WPARAM,w.LPARAM]
user.SendMessageW.argtypes=[w.HWND,w.UINT,w.WPARAM,w.LPARAM]
user.SendMessageW.restype=w.LPARAM
user.EnumChildWindows.argtypes=[w.HWND,ENUM,w.LPARAM]
user.EnumWindows.argtypes=[ENUM,w.LPARAM]

def windows(pid,root=None):
    found=[]
    @ENUM
    def take(handle,_):
        process=w.DWORD()
        user.GetWindowThreadProcessId(handle,ctypes.byref(process))
        if process.value==pid:
            name=ctypes.create_unicode_buffer(180)
            title=ctypes.create_unicode_buffer(180)
            user.GetClassNameW(handle,name,len(name))
            user.GetWindowTextW(handle,title,len(title))
            found.append((handle,name.value,title.value,user.GetDlgCtrlID(handle),bool(user.IsWindowVisible(handle))))
        return True
    if root is None:
        user.EnumWindows(take,0)
    else:
        user.EnumChildWindows(root,take,0)
    return found

def save_panel(pid,timeout=15):
    """Return the visible file picker owned by this application process."""
    deadline=monotonic()+timeout
    while monotonic()<deadline:
        panels=[handle for handle,cls,_,_,visible in windows(pid) if cls=='#32770' and visible]
        if len(panels)==1:
            panel=panels[0]
            edits=[handle for handle,cls,_,idx,visible in windows(pid,panel) if cls=='Edit' and visible and idx in [1001,1148,1152]]
            ok=user.GetDlgItem(panel,1)
            if len(edits)==1 and ok:
                return panel,edits[0],ok
        sleep(.08)
    raise RuntimeError('The application did not present an owned save dialog')

def enter_path(pid,path,timeout=15):
    """Only submit a new path inside the private test output."""
    path=Path(path).resolve()
    assert OUT.resolve() in path.parents and not path.exists()
    _,edit,ok=save_panel(pid,timeout)
    submit_test_path(edit,ok,path)

def submit_test_path(edit,ok,path):
    """Wait for the initial filename to settle, then check the exact destination before submitting."""
    assert OUT.resolve() in path.resolve().parents
    data=ctypes.create_unicode_buffer(str(path))
    current=ctypes.create_unicode_buffer(1024)
    for _ in range(8):
        user.SendMessageW(edit,0x000C,0,ctypes.addressof(data))
        sleep(.16)
        user.SendMessageW(edit,0x000D,len(current),ctypes.addressof(current))
        if current.value==str(path):
            user.PostMessageW(ok,0x00F5,0,0)
            return
    raise RuntimeError('The file dialog edited the destination unexpectedly')

def native_save(pid,path,timeout=15):
    """Write only a new file under the acceptance directory via the owned OS dialog."""
    path=Path(path).resolve()
    deadline=monotonic()+timeout
    enter_path(pid,path,timeout)
    while not path.exists() and monotonic()<deadline:
        sleep(.1)
    if not path.is_file():
        raise RuntimeError("No output from the application save dialog")
    return path

def request_close(proc):
    owners=[handle for handle,cls,title,_,_ in windows(proc.pid)
            if 'EasyMotorLab' in title and cls!='#32770']
    if not owners:raise RuntimeError('No owned workbench window')
    for handle in owners:user.PostMessageW(handle,0x0010,0,0)

def close_test_window(proc,page):
    if proc.poll() is not None:return
    for handle,cls,_,_,visible in windows(proc.pid):
        if cls=='#32770' and visible:user.PostMessageW(handle,0x0010,0,0)
    request_close(proc)
    try:
        discard=page.get_by_role('button',name='不保存并退出',exact=True)
        discard.wait_for(state='visible',timeout=2300)
        discard.click(no_wait_after=True,timeout=2000)
    except PlaywrightError:
        # A clean window can disappear before the query returns.
        pass
    proc.wait(timeout=6)

def fresh_port():
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]

@contextmanager
def desktop(p,exe,profile,errors,fallback=False):
    port=fresh_port()
    profile=Path(profile).resolve()
    assert OUT.resolve() in profile.parents
    profile.mkdir(parents=True,exist_ok=True)
    args=[
        '--remote-debugging-address=127.0.0.1',f'--remote-debugging-port={port}',
        '--no-first-run','--disable-background-networking','--disable-component-update',
        '--disable-sync','--disable-domain-reliability',
        '--host-resolver-rules="MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1"',
    ]
    if fallback:
        args.append('--disable-webgl')
    env={**os.environ,'WEBVIEW2_USER_DATA_FOLDER':str(profile),
        'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS':' '.join(args)}
    startup=subprocess.STARTUPINFO()
    startup.dwFlags|=subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow=0
    proc=subprocess.Popen([str(Path(exe).resolve())],cwd=profile,env=env,startupinfo=startup)
    address=f'http://127.0.0.1:{port}'
    browser=page=None
    try:
        deadline=monotonic()+35
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
        while monotonic()<deadline:
            if proc.poll() is not None: raise RuntimeError(f'Desktop exited with {proc.returncode}')
            try:
                with opener.open(address+'/json/version',timeout=0.4) as response:
                    if response.status==200:break
            except OSError:
                sleep(.12)
        else: raise RuntimeError("WebView2 did not launch before the timeout")
        browser=p.chromium.connect_over_cdp(address,timeout=12000)
        context=browser.contexts[0]
        page=context.pages[0] if context.pages else context.wait_for_event("page",timeout=9000)
        observe(page,errors)
        page.wait_for_load_state('networkidle',timeout=12000)
        yield proc,context,page
    finally:
        try:
            if page is not None and proc.poll() is None:
                close_test_window(proc,page)
        finally:
            if browser:browser.close()
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=5)
                raise RuntimeError('The owned test window did not exit cleanly')
