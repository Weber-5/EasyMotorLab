"""Install a locally built EasyMotorLab NSIS package, use the installed UI offline, then uninstall it."""
import argparse
from contextlib import contextmanager
import ctypes
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from time import monotonic, sleep
from uuid import uuid4
import winreg
from playwright.sync_api import sync_playwright, expect
from desktop_support import desktop,native_save
from workbench_support import ROOT,OUT,button,screen
from workbench_ui import exercise,reopen,DEVICES

HOST=ROOT/'apps/workbench/src-tauri/target/release'
UNINSTALL=r'Software\Microsoft\Windows\CurrentVersion\Uninstall\EasyMotorLab'
PRODUCT=r'Software\EasyMotorLab\EasyMotorLab'
VIEWS=[winreg.KEY_WOW64_32KEY,winreg.KEY_WOW64_64KEY]

def registry(root,subkey,view):
    try:
        with winreg.OpenKey(root,subkey,0,winreg.KEY_READ|view) as key:
            return {k:v for k,v,_ in [winreg.EnumValue(key,i) for i in range(winreg.QueryInfoKey(key)[1])]}
    except FileNotFoundError:
        return None

def run_hidden(args,timeout):
    startup=subprocess.STARTUPINFO()
    startup.dwFlags|=subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow=0
    subprocess.run([str(x) for x in args],startupinfo=startup,check=True,timeout=timeout)

def filehash(file):
    with file.open('rb') as f:
        h=sha256()
        for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
        return h.hexdigest()

def nsis_hash(file):
    """Tauri sets the three-byte bundle marker for packaging, then restores it."""
    raw=file.read_bytes()
    marker=b'__TAURI_BUNDLE_TYPE_VAR_UNK'
    assert raw.count(marker)==1
    return sha256(raw.replace(marker,b'__TAURI_BUNDLE_TYPE_VAR_NSS')).hexdigest()

def owned_target(folder):
    resolved=folder.resolve()
    if resolved.parent.parent!=OUT.resolve() or not resolved.parent.name.startswith('installed-check-') or resolved.name!='program':
        raise RuntimeError("Refusing an unowned test destination")
    return resolved

def ensure_clean_registry():
    for hive in [winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE]:
        for view in VIEWS:
            for path in (PRODUCT,UNINSTALL,r'Software\EasyMotorLab'):
                if registry(hive,path,view) is not None:
                    raise RuntimeError('Pre-existing EasyMotorLab installation or preferences. Use a clean test account.')
            if 'EasyMotorLab' in (registry(hive,r'Software\Microsoft\Windows\CurrentVersion\Run',view) or {}):
                raise RuntimeError('Existing startup entry. Use a clean test account.')

def remove_test_preference(target):
    # NSIS remembers the last install path after uninstall. Remove only the
    # value created by this test and only after checking ownership and content.
    for view in VIEWS:
        values=registry(winreg.HKEY_CURRENT_USER,PRODUCT,view)
        if not values:continue
        if set(values)-{'','Installer Language'} or Path(values.get('','')).resolve()!=target:
            raise RuntimeError('Unexpected settings left untouched')
        winreg.DeleteKeyEx(winreg.HKEY_CURRENT_USER,PRODUCT,view)
        parent=r'Software\EasyMotorLab'
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,parent,0,winreg.KEY_READ|view) as key:
            empty=winreg.QueryInfoKey(key)[:2]==(0,0)
        if empty:winreg.DeleteKeyEx(winreg.HKEY_CURRENT_USER,parent,view)

@contextmanager
def installation(installer,folder,record):
    if ctypes.windll.shell32.IsUserAnAdmin():
        raise RuntimeError('Use a normal, non-elevated Windows user')
    ensure_clean_registry()
    assert not folder.exists()
    target=owned_target(folder)
    exe=target/'EasyMotorLab.exe'
    uninstall=target/'uninstall.exe'
    expected=nsis_hash(HOST/'EasyMotorLab.exe')
    record.update(setup=installer.name,installerSHA256=filehash(installer),exeSHA256=expected,administrator=False)
    start=monotonic()
    run_hidden([installer,'/S','/NS','/D='+str(target)],150)
    record['installSeconds']=round(monotonic()-start,3)
    record['installedFiles']=sorted(str(f.relative_to(target)) for f in target.rglob('*') if f.is_file())
    print('Installed',record['installedFiles'],flush=True)
    if not exe.is_file() or filehash(exe)!=expected or not uninstall.is_file():
        raise RuntimeError("Installed files differ from the build. Inspect the private test installation.")
    try:
        entries=[registry(winreg.HKEY_CURRENT_USER,UNINSTALL,v) for v in VIEWS]
        assert any(s and Path(s['InstallLocation'].strip('"')).resolve()==target for s in entries), entries
        assert not any(registry(winreg.HKEY_LOCAL_MACHINE,UNINSTALL,v) for v in VIEWS)
        record['registeredFor']='currentUser'
        yield exe
    finally:
        assert owned_target(target)==target and uninstall.resolve().parent==target and exe.resolve().parent==target
        assert filehash(exe)==expected
        start=monotonic()
        run_hidden([uninstall,'/S'],90)
        while target.exists() and monotonic()-start<25:sleep(.2)
        if exe.exists() or uninstall.exists():
            raise RuntimeError('NSIS did not remove the test application')
        remove_test_preference(target)
        ensure_clean_registry()
        record.update(uninstalled=True,uninstallSeconds=round(monotonic()-start,3))
        print('Uninstalled',flush=True)

def save(proc,folder,control,name):
    control.click()
    return native_save(proc.pid,folder/name,timeout=25)

def check(exe,root,kind,engine,software,rounds):
    errors=[]
    def run_window(tag,action):
        profile=root/(tag+'-'+kind)
        with desktop(engine,exe,profile,errors,software) as (proc,context,page):
            assert page.url in ['http://tauri.localhost/','https://tauri.localhost/'],page.url
            context.set_offline(True)
            calls=[]
            page.on("request",lambda req: calls.append(req.url) if not req.url.startswith(
                ('http://tauri.localhost/','https://tauri.localhost/','http://ipc.localhost/','ipc:','data:','blob:')) else None)
            print(tag,kind,context.browser.version,flush=True)
            try:
                data=action(proc,page)
                assert not errors,errors
                assert not calls,calls
                return data
            except Exception:
                screen(page,'desktop-failed-'+kind)
                (root/('failure-'+kind+'.txt')).write_text(page.locator('body').inner_text(),encoding='utf-8')
                print('Errors',errors,flush=True)
                raise
    def perform(proc,page):
        save_as=lambda control,name: save(proc,root,control,name)
        evidence,file=exercise(page,kind,save_as,rounds,'win')
        evidence['browser']=page.context.browser.version
        evidence['display']=page.evaluate('() => [innerWidth,innerHeight,devicePixelRatio]')
        evidence['externalRequests']=0
        return evidence,file
    result,file=run_window('first',perform)
    run_window('reopened',lambda proc,page:reopen(page,kind,file,result))
    result['status']='pass'
    return result

def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--installer',type=Path,default=HOST/'bundle/nsis/EasyMotorLab_1.0.0_x64-setup.exe')
    cli.add_argument('--kind',choices=DEVICES)
    cli.add_argument('--software',action='store_true')
    cli.add_argument('--rounds',type=int,default=1)
    args=cli.parse_args()
    setup=args.installer.resolve(strict=True)
    if setup.parent not in [(HOST/'bundle/nsis').resolve(),(ROOT/'output/release').resolve()] or not setup.name.startswith('EasyMotorLab') or setup.suffix!='.exe':
        cli.error('Choose an EasyMotorLab installer built in this checkout.')
    root=OUT/('installed-check-'+uuid4().hex[:10])
    root.mkdir()
    print('Evidence',root,flush=True)
    record={'results':[]}
    def persist():
        (root/'acceptance.json').write_text(json.dumps(record,ensure_ascii=False,indent=2),encoding='utf8')
    try:
        with installation(setup,root/'program',record) as exe, sync_playwright() as engine:
            for kind in ([args.kind] if args.kind else DEVICES):
                result=check(exe,root,kind,engine,args.software,args.rounds)
                assert result['mode']==('ortho' if args.software else 'webgl')
                assert result['reopened']
                record['results'].append(result)
                persist()
    finally:
        persist()

if __name__=='__main__':
    main()
