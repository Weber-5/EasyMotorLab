"""Fault injection and recovery at the public workbench entry. Uses only in-memory test inputs."""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from uuid import uuid4
import json
import re
from zipfile import ZipFile
from playwright.sync_api import sync_playwright,expect
from workbench_support import launch,served,OUT,ROOT,observe,button,tab,screen,painted
from workbench_ui import choose,commit,param,key,download

def package(page,m):
    # External authoring convention. Do not reach into the workbench state.
    return page.evaluate("""async machine=>{
        const json=JSON.stringify(machine,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
          ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
        const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(json))
        return JSON.stringify({format:'EasyMotorLab.machine',version:1,
         key:machine.id+'@'+machine.revision,machine,sha256:Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')})
    }""",m).encode('utf8')

def preview(page,data):
    button(page,'导入设备').click()
    page.locator('input[accept=".json"]').first.set_input_files(
        {'name':'教学设备.emdevice.json','mimeType':'application/json','buffer':data})
    expect(page.locator('dialog[open] .info')).to_be_visible()

def grab(page,kind,folder):
    card=page.locator(f'.entry[data-device="{key(kind)}"]')
    card.locator('..').locator('button.details').click()
    path=download(page,folder,button(page,'导出设备包'),kind+'-sample.json')
    button(page,'关闭').click()
    return json.loads(path.read_text(encoding='utf-8-sig'))['machine']

def empty_library(page,folder):
    """An empty project with an obsolete active reference must not silently select a different machine."""
    data={'library':[],'sessions':{},'digits':3,'fallback':False,'active':'absent@1.0'}
    body=json.dumps(data,sort_keys=True,separators=(',',':')).encode()
    envelope={'format':'EasyMotorLab.project','version':1,'data':data,'sha256':sha256(body).hexdigest()}
    file=folder/'empty.emlab'
    with ZipFile(file,'w') as z:
        z.writestr('project.json',json.dumps(envelope))
    page.locator('input[accept=".emlab"]').set_input_files(file)
    expect(page.locator('dialog[open]')).to_contain_text('上次设备引用失效')
    button(page,'确认打开').click()
    expect(page.locator('.nothing')).to_contain_text('设备库为空')
    expect(page.locator('.entry,.workbench,canvas')).to_have_count(0)
    button(page,'导入教学设备包').press('Enter')
    expect(button(page,'选择设备包 JSON')).to_be_visible()
    button(page,'取消').press('Enter')
    expect(button(page,'打开项目')).to_be_enabled()
    button(page,'新建项目').press('Enter')
    button(page.locator('dialog[open]'),'新建项目').press('Enter')
    expect(page.locator('.entry')).to_have_count(5)

def pending_edits(page,folder):
    choose(page,'dc')
    expect(page.locator('.unsaved')).to_have_count(0)
    tab(page,'electrical')
    param(page,'load').fill('8.32')
    expect(page.locator('.unsaved')).to_have_count(1)
    button(page,'放弃当前草稿').click()
    expect(page.locator('.unsaved')).to_have_count(0)
    tab(page,'lab')
    page.get_by_label('趋势预测',exact=True).fill('实验 A')
    button(page,'新建项目').click()
    button(page,'取消').click()
    expect(page.get_by_label('趋势预测',exact=True)).to_have_value('实验 A')
    button(page,'新建项目').click()
    saved=download(page,folder,button(page,'保存后新建'),'first.emlab')
    choose(page,'im')
    tab(page,'lab')
    page.get_by_label('趋势预测',exact=True).fill('实验 B')
    page.locator('input[accept=".emlab"]').set_input_files(saved)
    button(page,'取消').click()
    expect(page.get_by_label('趋势预测',exact=True)).to_have_value('实验 B')
    page.locator('input[accept=".emlab"]').set_input_files(saved)
    another=download(page,folder,button(page,'保存后打开'),'second.emlab')
    expect(page.get_by_label('趋势预测',exact=True)).to_have_value('实验 A')
    expect(page.locator('.unsaved')).to_have_count(0)
    page.locator('input[accept=".emlab"]').set_input_files(another)
    button(page,'确认打开').click()
    expect(page.get_by_label('趋势预测',exact=True)).to_have_value('实验 B')

def library(page,folder):
    for kind in ('im','transformer'):
        m=grab(page,kind,folder)
        m['id']='lesson.'+kind
        m['distribution']='unknown'
        m['defaults']['voltage']=193
        data=package(page,m)
        preview(page,data)
        expect(page.locator('dialog[open]')).to_contain_text('不随软件分发')
        button(page,'取消').click()
        selector=f'[data-device="lesson.{kind}@1.0"]'
        expect(page.locator(selector)).to_have_count(0)
        preview(page,data)
        button(page,'确认接入').click()
        expect(page.locator('.statusline')).to_contain_text('lesson.'+kind)
        tab(page,'electrical')
        expect(param(page,'voltage')).to_have_value('193')
        button(page,'设备库').click()
        page.reload(wait_until='networkidle')
        expect(page.locator(selector)).to_have_count(1)
        preview(page,package(page,{**m,'name':'同修订冲突'}))
        expect(page.locator('dialog[open]')).to_contain_text('冲突')
        button(page,'取消').click()
        expect(page.locator(selector)).to_have_count(1)
        assert sha256(data).digest()==sha256(package(page,m)).digest()
    preview(page,b'{"version":1,"script":"never"}')
    expect(page.locator('dialog[open]')).to_contain_text('预检未通过')
    button(page,'取消').click()
    m=grab(page,'sm',folder)
    m.update(id='missing.material',distribution='unknown')
    del m['defaults']['muIron']
    preview(page,package(page,m))
    expect(page.locator('dialog[open]')).to_contain_text('muIron')
    button(page,'确认接入').click()
    tab(page,'field')
    expect(page.locator('.stage')).to_contain_text('muIron')
    tab(page,'electrical')
    button(page,'计算稳态').click()
    expect(page.locator('.data-state')).to_contain_text('已完成')

def migration(page,folder):
    button(page,'导入设备').click()
    button(page,'只读迁移旧配置').click()
    button(page,'永磁机不兼容').click()
    expect(button(page,'确认并打开新草稿')).to_be_disabled()
    button(page,'多绕组与零电流').click()
    expect(button(page,'确认并打开新草稿')).to_be_enabled()
    screen(page,'edge-migration')
    button(page,'确认并打开新草稿').click()
    expect(page.locator('dialog [data-param="sourceField"]')).to_have_value('0')
    button(page,'提交修改').click()
    tab(page,'field')
    expect(param(page,'sourceField')).to_have_value('0')
    button(page,'计算磁场').click()
    expect(page.locator('.readout')).to_be_visible()
    # The old configuration has nonzero stator excitation despite 0 A on
    # the rotor. A zero field requires all three stator sources to be off.
    expect(page.locator('.magnetics .zero')).to_have_count(0)
    for phase in ['A','B','C']:
        param(page,'source'+phase).fill('0')
    commit(page)
    button(page,'计算磁场').click()
    expect(page.locator('.magnetics .zero')).to_be_visible()
    button(page,'导入设备').click()
    button(page,'只读迁移旧配置').click()
    button(page,'多绕组与零电流').click()
    expect(button(page,'确认并打开新草稿')).to_be_disabled()

def editing(page,folder):
    choose(page,'sm')
    button(page,'设备信息与模型假设').click()
    expect(page.locator('dialog[open]')).to_contain_text('独立软件对照')
    button(page,'关闭').press('Enter')
    tab(page,'field')
    display=page.get_by_label('定子内半径显示单位',exact=True)
    expect(param(page,'boreR')).to_have_value('72')
    display.select_option('m')
    expect(param(page,'boreR')).to_have_value('0.072')
    param(page,'boreR').fill('0.072')
    expect(page.locator('.context .primary')).to_have_count(0)
    param(page,'sourceField').fill('1.18')
    tab(page,'electrical')
    param(page,'frequency').fill('48')
    button(page,'全部参数').click()
    modal=page.locator('dialog[open]')
    expect(modal).to_contain_text('2 项修改')
    modal.get_by_label('环境温度显示单位',exact=True).select_option('K')
    expect(modal.locator('#all-ambient')).to_have_value('293.15')
    button(modal,'提交修改').click()
    expect(page.locator('.edit-case')).to_contain_text('r2')
    button(page,'绕组与总成').click()
    second=modal.locator('article').nth(1)
    second.locator('input').fill('19')
    second.locator('select').select_option('-1')
    expect(button(modal,'提交修改')).to_be_disabled()
    button(second,'对调').click()
    expect(button(modal,'提交修改')).to_be_enabled()
    button(modal,'提交修改').click()
    expect(page.locator('.edit-case')).to_contain_text('r3')
    button(page,'绕组与总成').click()
    expect(second.locator('input')).to_have_value('19')
    expect(modal.locator('article').first.locator('input')).to_have_value('18')
    modal.get_by_role('button',name=re.compile('预览.*电磁总成')).first.click()
    button(page,'确认更换总成').click()
    expect(page.locator('.machine-label')).to_contain_text('隐极')
    expect(page.locator('[data-part="rotor.shoe"]')).to_have_count(0)
    expect(page.locator('[data-part="rotor.wedges"]')).to_be_visible()
    page.locator(f'.device-rail [data-device="{key("sm")}"]').click()
    expect(param(page,'frequency')).to_have_value('48')
    expect(page.locator('.edit-case')).to_contain_text('r3')
    tab(page,'field')
    expect(param(page,'sourceField')).to_have_value('1.18')
    button(page,'计算磁场').click()
    expect(page.locator('.readout')).to_be_visible()
    expect(page.locator('.reference')).to_have_count(0)

def dependencies(page,folder):
    page.route('**/em_field-*.wasm',lambda route:route.fulfill(status=200,body=b'invalid kernel',content_type='application/wasm'))
    page.reload(wait_until='networkidle')
    choose(page,'dc')
    tab(page,'field')
    expect(button(page,'计算磁场')).to_be_disabled()
    expect(page.locator('.statusline')).to_contain_text('内核缺失')
    tab(page,'electrical')
    button(page,'计算稳态').click()
    expect(page.locator('.data-state')).to_contain_text('已完成')
    page.unroute('**/em_field-*.wasm')
    button(page,'设置').click()
    button(page,'重新检查').click()
    expect(page.locator('.settings')).to_contain_text('二维静磁场 · 校验通过')
    button(page,'第三方组件与许可').click()
    expect(page.locator('dialog pre')).to_contain_text('Microsoft Edge WebView2 Runtime')
    button(page,'关闭窗口').click()
    button(page,'完成').click()
    tab(page,'field')
    button(page,'计算磁场').click()
    expect(page.locator('.readout')).to_be_visible()

def storage(page,folder):
    page.add_init_script("""Object.defineProperty(window,'localStorage',{get(){throw new DOMException('no storage','SecurityError')}})""")
    page.reload(wait_until='networkidle')
    button(page,'设置').click()
    expect(page.locator('.settings')).to_contain_text('设备库不可读')
    button(page,'完成').click()
    m=grab(page,'dc',folder)
    m.update(id='storage.test',distribution='local')
    preview(page,package(page,m))
    button(page,'确认接入').click()
    expect(page.locator('.toast')).to_contain_text('不可写')
    tab(page,'electrical')
    button(page,'计算稳态').click()
    expect(page.locator('.data-state')).to_contain_text('已完成')
    file=download(page,folder,button(page,'保存项目'),'recovered.emlab')
    assert file.stat().st_size>1000
    page.locator('input[accept=".emlab"]').set_input_files(
        {'name':'corrupt.emlab','mimeType':'application/octet-stream','buffer':b'corrupted'})
    expect(page.locator('.toast')).to_contain_text('损坏')
    expect(page.locator('.statusline')).to_contain_text('storage.test')

def simultaneous(page,folder):
    choose(page,'sm')
    tab(page,'field')
    button(page,'位置扫描').click()
    page.get_by_label('终角',exact=True).fill('120')
    page.get_by_label('机械角步长',exact=True).fill('3')
    button(page,'开始扫描').click()
    expect(button(page,'取消')).to_be_visible()
    tab(page,'electrical')
    button(page,'计算稳态').click()
    button(page,'计算与对照').click()
    modal=page.locator('dialog[open]')
    button(modal,'取消本次').click()
    expect(modal.locator('[data-status=cancelled]')).to_have_count(1)
    expect(modal.locator('[data-status=success]')).to_have_count(1)
    expect(modal).to_contain_text('不合并为一条测量')
    screen(page,'edge-simultaneous')
    button(page,'关闭窗口').click()
    expect(page.locator('.data-state')).to_contain_text('已完成')
    tab(page,'field')
    expect(page.locator('.data-state')).to_contain_text('已取消')
    button(page,'静磁快照').click()
    button(page,'计算磁场').click()
    expect(page.locator('.readout')).to_be_visible()
    expect(page.locator('.reference')).to_contain_text('4.98%')
    param(page,'refinement').fill('6')
    commit(page)
    button(page,'计算磁场').click()
    expect(page.locator('.reference')).to_contain_text('1.12%')
    page.get_by_label('FEMM 参考').select_option(index=1)
    expect(page.locator('.reference')).to_contain_text('0.99%')
    screen(page,'edge-reference')

def recovery(page,folder):
    choose(page,'dc')
    tab(page,'electrical')
    param(page,'given').select_option('speed')
    param(page,'speed').fill('')
    param(page,'given').select_option('load')
    expect(page.locator('.context .primary')).to_be_disabled()
    expect(page.locator('#input-speed')).to_be_visible()
    button(page,'恢复转速原值').click()
    expect(page.locator('.context .primary')).to_have_count(0)
    page.locator(f'.device-rail [data-device="{key("im")}"]').click()
    page.locator('[data-part="stator.armature.B"]').press('Enter')
    tab(page,'field')
    expect(page.locator('.probe select option:checked')).to_contain_text('B · 槽')
    page.locator(f'.device-rail [data-device="{key("sm")}"]').click()
    tab(page,'field')
    button(page,'位置扫描').click()
    button(page,'开始扫描').click()
    button(page,'下一帧').click()
    button(page,'播放').click()
    page.get_by_label('终角',exact=True).fill('60')
    expect(page.locator('.playback,.readout')).to_have_count(0)
    expect(page.locator('.notice')).to_contain_text('请重新求解')
    button(page,'静磁快照').click()
    expect(page.locator('.readout')).to_have_count(0)
    button(page,'计算与对照').click()
    page.locator('.ledger button').first.click()
    expect(page.get_by_label('终角',exact=True)).to_have_value('30')
    expect(page.get_by_label('终角',exact=True)).to_be_disabled()
    expect(page.locator('.readout')).to_be_visible()
    button(page,'退出回看').click()
    expect(page.locator('.readout')).to_have_count(0)
    button(page,'位置扫描').click()
    expect(page.get_by_label('终角',exact=True)).to_have_value('60')

def main():
    parser=ArgumentParser(description=__doc__)
    checks=[empty_library,pending_edits,library,migration,editing,dependencies,storage,simultaneous,recovery]
    parser.add_argument('--only',choices=[f.__name__ for f in checks])
    args=parser.parse_args()
    folder=OUT/('edge-'+uuid4().hex[:10])
    folder.mkdir()
    print('Evidence',folder,flush=True)
    results={}
    with served() as url,sync_playwright() as p:
        browser=launch(p)
        for check in checks:
            if args.only and check.__name__!=args.only:continue
            errors=[]
            page=browser.new_page(viewport={'width':1366,'height':768})
            observe(page,errors)
            page.set_default_timeout(6000)
            try:
                page.goto(url,wait_until='networkidle')
                check(page,folder)
            except Exception as ex:
                import traceback
                traceback.print_exc()
                errors.append(str(ex).splitlines()[0])
                screen(page,'edge-'+check.__name__+'-failed')
                (folder/(check.__name__+'.txt')).write_text(page.locator('body').inner_text(),encoding='utf8')
            finally:
                page.close()
                results[check.__name__]=errors
                print(check.__name__,errors or 'pass',flush=True)
        browser.close()
    (folder/'summary.json').write_text(json.dumps(results,indent=2,ensure_ascii=False),encoding='utf8')
    if any(results.values()):raise SystemExit(1)
if __name__=='__main__':main()
