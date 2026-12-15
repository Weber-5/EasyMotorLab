"""Build the offline third-party notice from the locked Windows and wasm dependencies."""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
import json
import re
import subprocess
import tomllib

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / 'apps/workbench'
LICENSES = Path(__file__).parent / 'licenses'
DEST = ROOT / 'assets/legal/THIRD_PARTY_NOTICES.txt'
PERMITTED = {'MIT', 'MIT-0', 'ISC', 'Zlib', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause',
             'Apache-2.0', 'MPL-2.0', 'Unicode-3.0', 'CC0-1.0', 'Unlicense'}
SPECIAL = {
    ('webview2-com-sys','0.39.1'):'webview2-rs.txt',
    ('webview2-com','0.39.1'):'webview2-rs.txt',
    ('webview2-com-macros','0.8.1'):'webview2-rs.txt',
    ('alloc-stdlib','0.3.0'):'alloc-stdlib-0.3.txt',
}
SDK_STATIC_SHA256 = '89c6b872783b8f6c3cedbff618adb42082d455c615453ae10cfc753f1e8f25d8'
def read_text(path):
    raw=path.read_bytes()
    try:
        text=raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        text=raw.decode('cp1252')
    return '\n'.join(s.rstrip() for s in text.splitlines()).strip()

def metadata(manifest,target):
    return json.loads(subprocess.check_output(['cargo','metadata','--format-version=1',
        '--manifest-path',str(manifest),'--filter-platform',target,'--locked','--offline'],cwd=ROOT))

def allowed(expression):
    names=set(re.findall(r'[A-Za-z0-9.-]+',expression or ''))-{'OR','AND'}
    return bool(names) and names<=PERMITTED

def collect():
    texts={}
    entries={}
    def register(label,expression,source,licenses):
        if not allowed(expression):
            raise ValueError('Needs license review: '+label+' '+str(expression))
        hashes=[]
        for path in licenses:
            text=read_text(path)
            if text==expression:continue  # SPDX-only sidecar, not the license grant.
            if len(text)<100:raise ValueError('Missing grant: '+label)
            key=sha256(text.encode()).hexdigest()
            texts[key]=text
            hashes.append(key)
        if not hashes:raise ValueError('No bundled license text: '+label)
        entries[label]=(expression,source,sorted(set(hashes)))

    cargo={}
    for source,target in [(ROOT/'Cargo.toml','wasm32-unknown-unknown'),(APP/'src-tauri/Cargo.toml','x86_64-pc-windows-msvc')]:
        meta=metadata(source,target)
        packages=tomllib.loads((source.parent/'Cargo.lock').read_text(encoding='utf8'))['package']
        for p in meta['packages']:
            if p['source'] is None:
                if not Path(p['manifest_path']).resolve().is_relative_to(ROOT):
                    raise ValueError('External path in release dependencies.')
                continue
            if p['source']!='registry+https://github.com/rust-lang/crates.io-index':
                raise ValueError('Unreviewed registry or Git dependency.')
            name,ver=p['name'],p['version']
            lock=next(item for item in packages if item['name']==name and item['version']==ver)
            if not lock.get('checksum'):raise ValueError('Missing checksum '+name)
            cargo[name,ver]=p

    mpl=next(Path(p['manifest_path']).parent/'LICENSE.txt' for p in cargo.values() if p['name']=='option-ext')
    for (name,ver),p in sorted(cargo.items()):
        directory=Path(p['manifest_path']).parent
        licenses=[f for f in sorted(directory.iterdir()) if f.is_file() and
            re.match('^(licen[cs]e|notice|copying|unlicense)',f.name,re.I) and not f.name.endswith('.spdx')]
        if (name,ver) in SPECIAL:licenses.append(LICENSES/SPECIAL[name,ver])
        if name=='selectors' and p['license']=='MPL-2.0':licenses.append(mpl)
        if name=='webview2-com-sys':
            static=directory/'x64/WebView2LoaderStatic.lib'
            if sha256(static.read_bytes()).hexdigest()!=SDK_STATIC_SHA256:
                raise ValueError('WebView2 SDK changed. Match its notices before bundling.')
        link=f'https://crates.io/api/v1/crates/{name}/{ver}/download'
        register('Rust / '+name+' '+ver,p['license'],link,licenses)
    node=json.loads((APP/'package-lock.json').read_text(encoding='utf8'))
    for key,p in node['packages'].items():
        if not key or p.get('dev'):continue
        if not p.get('integrity') or not p['resolved'].startswith('https://registry.npmjs.org/'):
            raise ValueError('Unreviewed npm package: '+key)
        files=[f for f in sorted((APP/key).iterdir()) if f.is_file() and
            re.match(r'^(licen[cs]e|notice|copying|thirdpartynotice)',f.name,re.I)]
        name=key.split('node_modules/')[-1]
        register('npm / '+name+' '+p['version'],p['license'],p['resolved'],files)
    root=Path(subprocess.check_output(['rustc','--print','sysroot'],text=True).strip())/'share/doc/rust/licenses'
    rust=subprocess.check_output(['rustc','-V'],text=True).split()[1]
    register('Rust standard library '+rust,'MIT OR Apache-2.0',
        f'https://doc.rust-lang.org/{rust}/COPYRIGHT-library.html',[root/'MIT.txt',root/'Apache-2.0.txt'])
    register('WebView2 SDK loader 1.0.3800.47','BSD-3-Clause',
        'https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47',
        [LICENSES/('Microsoft.Web.WebView2-1.0.3800.47-'+key+'.txt') for key in ('LICENSE','NOTICE')])
    register('NSIS installer utilities 0.6.1','MIT','https://github.com/tauri-apps/nsis-tauri-utils/releases/tag/nsis_tauri_utils-v0.6.1',
        [LICENSES/'nsis-tauri-utils-0.6.1.txt'])
    # NSIS aggregates the installer and its several separately licensed codecs.
    nsis=read_text(LICENSES/'nsis-3.13.txt')
    nsis_hash=sha256(nsis.encode()).hexdigest()
    texts[nsis_hash]=nsis
    entries['NSIS 3.13']=('NSIS COPYING (zlib/libpng, bzip2 and CPL-1.0)',
      'https://sourceforge.net/projects/nsis/files/NSIS%203/3.13/',[nsis_hash])
    return entries,texts

def render():
    entries,texts=collect()
    numbering={key:i+1 for i,key in enumerate(sorted(texts))}
    header="""EasyMotorLab / 第三方组件声明 / Third-party notices

本地程序、数值内核和安装程序的第三方组件保留各自许可证。清单还列出可能只在构建时使用的依赖。
来源链接供复核，软件不会为打开本页发起网络请求。未随应用分发教科书、系统字体和外部求解程序。

The list includes dependencies of the Windows and WebAssembly build graphs. Each numbered
notice below is reproduced once, with references from the packages to which it applies.
For unmodified components under MPL-2.0 their complete Source Code Form is available
at the version-specific crates.io download URLs below. None of these terms grants a
license to other material in this package.
Microsoft Edge WebView2 Runtime is a separately licensed Microsoft product. The offline
installer includes Microsoft's unmodified signed Evergreen Standalone Installer.
https://developer.microsoft.com/microsoft-edge/webview2/

COMPONENT INDEX
"""
    out=[header]
    for label,(expr,url,hashes) in sorted(entries.items()):
        refs=', '.join(str(numbering[k]) for k in hashes)
        out.append(f'{label} | {expr} | [{refs}]\n  {url}\n')
    for key,n in numbering.items():
        out.append(f'\n=== [{n}] ===\n{texts[key]}\n')
    return '\n'.join(out)

if __name__=='__main__':
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('--write',action='store_true',help='Regenerate the reviewed notice after a dependency update')
    options=parser.parse_args()
    notice=render()
    if options.write:
        DEST.parent.mkdir(parents=True,exist_ok=True)
        DEST.write_text(notice,encoding='utf8',newline='\n')
    elif not DEST.is_file() or DEST.read_text(encoding='utf8')!=notice:
        raise SystemExit('Different dependency or license file. Inspect the source and regenerate the notice.')
    print('Verified',notice.count(' | ['),'dependency notices;',len(notice.encode()),'bytes.')
