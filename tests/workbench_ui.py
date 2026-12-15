"""AT-01 through AT-10 through the real workbench entry. Run after npm run build."""
import argparse
from functools import partial
import json
from pathlib import Path
import re
from time import monotonic
from uuid import uuid4
from playwright.sync_api import expect,sync_playwright

from workbench_support import ROOT,OUT,launch,observe,painted,screen,served,tab,button
from assembly_ui import CASES,EXERCISE
from verify_exports import verify

DEVICES = {m["kind"]:m for m in json.loads((ROOT/"assets/teaching/catalog.json").read_text(encoding="utf-8"))}
CONDITIONS = {
    'dc':('load',[2.5,9.3],'电枢电流量程'),
    'im':('load',[2.5,9.3],'定子线电流量程'),
    'sm':('field',[.70,.8,.9,1,1.1,1.15,1.2,1.25,1.3,1.4,1.5,1.6,1.7,1.269],'定子线电流量程'),
    'round':('field',[1.02,1.2],'定子线电流量程'),
    'transformer':('voltage',[97,154.5],'一次电流量程'),
}

def key(kind):
    m=DEVICES[kind]
    return m['id']+'@'+m['revision']

def choose(page,kind):
    page.locator(f'.library [data-device="{key(kind)}"]').press("Enter")
    expect(page.locator('canvas[data-ready=true]')).to_be_visible()
    expect(page.locator('.machine-label')).to_contain_text(DEVICES[kind]['name'])

def location(page,selector):
    return page.locator(selector).evaluate("e=>({width:e.clientWidth,height:e.clientHeight,overflowX:e.scrollWidth-e.clientWidth,overflowY:e.scrollHeight-e.clientHeight})")

def param(page,name):
    item=page.locator(f'#input-{name}')
    group=item.locator('xpath=ancestor::details[1]')
    if group.get_attribute('open') is None:
        group.locator('summary').click()
    return item

def commit(page):
    page.locator('.context button.primary').click()
    expect(page.locator('.context button.primary')).to_have_count(0)
    painted(page)

def choose_value(page,name,value):
    item=param(page,name)
    if float(item.input_value())==value:
        return
    item.fill(str(value))
    item.press('Tab')
    commit(page)

def layout(page):
    result = {name:location(page,name) for name in ['.workbench','.stage','.inspector','.context']}
    for name in ['.workbench','.stage','.inspector']:
        assert result[name]['overflowX']<=2,(name,result)
    return result

def export_pair(page,save,prefix,field=False):
    button(page,'导出数据').click()
    modal=page.locator('dialog[open]')
    modal.wait_for()
    which='独立磁场' if field else '实验记录'
    modal.get_by_role("button",name=re.compile("^"+which)).click()
    output={}
    for fmt in ['CSV','JSON']:
        button(modal,fmt).click()
        output[fmt]=save(button(modal,'导出 '+fmt),prefix+'.'+fmt.lower())
    button(modal,'关闭').click()
    data=json.loads(output['JSON'].read_text(encoding='utf-8-sig'))
    verify(data,output['CSV'].read_bytes().decode('utf-8-sig'))
    assert all(s not in output['JSON'].read_text(encoding='utf8') for s in ['private-user','private-token','Users\\'])
    assert all(s not in output['CSV'].read_text(encoding='utf-8-sig') for s in ['private-user','private-token','Users\\'])
    return data

def download(page,folder,control,name):
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/name
    with page.expect_download(timeout=20000) as pending:
        control.click()
    pending.value.save_as(path)
    return path

def exercise(page,kind,save,rounds=1,prefix='browser'):
    label=prefix+'-'+kind
    result={'kind':kind,'machine':key(kind),'rounds':rounds,'layout':{}}
    choose(page,kind)
    target=CASES[kind]
    canvas=page.locator('canvas[data-ready=true]')
    result['mode']=canvas.get_attribute("data-mode")
    result['layout']['assembly']=layout(page)
    if rounds:
        assert page.evaluate(EXERCISE,[target,rounds])==target
        button(page,'清除选择').click()
        bounds=canvas.bounding_box()
        canvas.click(position={'x':bounds['width']*.43,'y':bounds['height']*.46})
        expect(page.locator('.row.current')).to_have_count(1)
    page.locator(f'[data-part="{target}"]').press('Enter')
    screen(page,label+'-assembly')
    canvas.focus()
    for k in ['ArrowLeft','ArrowUp','=',']']:page.keyboard.press(k)
    before=canvas.get_attribute("data-explode")
    button(page,"查看电气解释").press("Enter")
    expect(page.locator(".symbol.linked").first).to_be_visible()
    page.locator(".symbol.linked").first.press("Enter")
    button(page,'定位部件').click()
    expect(canvas).to_have_attribute("data-explode",before)
    expect(page.locator(f'.current [data-part="{target}"]')).to_be_visible()
    tab(page,'field')
    bad='windowWidth' if kind=='transformer' else 'boreR'
    param(page,bad).fill('20' if kind=='transformer' else '71')
    expect(button(page,'计算磁场')).to_be_disabled()
    expect(page.locator('.invalid')).to_be_visible()
    screen(page,label+'-rejected')
    button(page,'放弃当前草稿').click()
    expect(button(page,'计算磁场')).to_be_enabled()
    button(page,'计算磁场').press('Enter')
    button(page,'原始序列').wait_for()
    result['layout']['field']=layout(page)
    screen(page,label+'-field')
    button(page,'原始序列').click()
    expect(page.locator('dialog[open] tbody tr').first).to_be_visible()
    button(page,'关闭序列').click()
    data=export_pair(page,save,label+'-field',True)
    result.update(fieldSamples=len(data['samples']),residual=data['residual'],triangles=data['mesh']['triangles'])
    tab(page,'electrical')
    button(page,'计算稳态').press('Enter')
    expect(page.locator('.data-state')).to_contain_text('已完成')
    expect(page.locator('.symbol.linked').first).to_be_visible()
    result['layout']['electrical']=layout(page)
    screen(page,label+'-electrical')
    if kind=='dc':
        assert '三相相序' not in page.locator('.stage').inner_text()
        assert page.locator('#input-sequence').count()==0
    if kind=='transformer':
        assert page.locator('#input-load,#input-speed,#input-angleDeg').count()==0
    # The same wire can be edited from both panes. Mechanical and magnetic
    # couplings never stand in for the missing electrical path.
    button(page,'虚拟接线').click()
    page.get_by_role("button",name=re.compile("^断开 ")).first.press("Enter")
    tab(page,'lab')
    button(page,'检查实验').click()
    expect(page.locator('.wiring')).to_be_visible()
    expect(button(page,'启动实验')).to_have_count(0)
    expect(page.locator('.wiring .alerts')).to_be_visible()
    button(page,'恢复指导接线').press('Enter')
    button(page,'返回实验台').click()
    independent,points,meter=CONDITIONS[kind]
    page.get_by_label('趋势预测',exact=True).fill('private-user 预测')
    # A deliberately undersized ammeter produces a traceable failed attempt,
    # never a successful reading. Reconfigure and start another independent run.
    button(page,'仪表与任务').click()
    page.get_by_label(meter,exact=True).fill('0.0001')
    button(page,'检查实验').click()
    button(page,'启动实验').click()
    badpoint=button(page,'保存异常尝试')
    expect(badpoint).to_be_enabled()
    expect(button(page,'记录数据')).to_be_disabled()
    badpoint.click()
    expect(button(page,'回看测点 1')).to_be_visible()
    button(page,'仪表与任务').click()
    button(page,'重新配置并解除锁定').click()
    button(page,'采用本侧建议量程').click()
    button(page,'检查实验').press('Enter')
    button(page,'启动实验').press('Enter')
    ready=button(page,'记录数据')
    expect(ready).to_be_enabled()
    # Teacher locks are honored in other views as well.
    tab(page,'electrical')
    expect(param(page,'frequency' if kind=='transformer' else 'voltage')).to_be_disabled()
    tab(page,'lab')
    n=1
    for i,value in enumerate(points):
        choose_value(page,independent,value)
        expect(ready).to_be_enabled()
        if not i:
            page.get_by_label('采点备注').fill('private-token "测试,备注"')
        ready.press('Enter')
        n+=1
        expect(button(page,'回看测点 '+str(n))).to_have_count(1)
    ready.press('Enter')
    n+=1
    expect(button(page,'回看测点 '+str(n))).to_have_count(1)
    button(page,'暂停').click()
    expect(page.locator('.laboratory .status')).to_have_text('暂停')
    expect(ready).to_have_count(0)
    expect(button(page,'保存异常尝试')).to_have_count(0)
    button(page,'继续').click()
    expect(ready).to_be_enabled()
    result['layout']['lab']=layout(page)
    page.locator('.inspector').evaluate('e=>e.scrollTop=0')
    page.locator('.stage').evaluate('e=>e.scrollTop=0')
    screen(page,label+'-lab')
    # Draft preservation on replay and switching.
    item=param(page,independent)
    item.fill('1.2345')
    expect(ready).to_be_disabled()
    button(page,'回看测点 2').press('Enter')
    expect(page.locator('.context .data-state')).to_contain_text('回看')
    tab(page,'electrical')
    assert float(param(page,independent).input_value())==points[0]
    expect(button(page,'计算稳态')).to_be_disabled()
    tab(page,'field')
    expect(button(page,'原始序列')).to_have_count(0)
    button(page,'退出回看').click()
    tab(page,'lab')
    assert param(page,independent).input_value()=='1.2345'
    other='dc' if kind=='transformer' else 'transformer'
    page.locator(f'.device-rail [data-device="{key(other)}"]').click()
    button(page,'取消换机').click()
    assert param(page,independent).input_value()=='1.2345'
    page.locator(f'.device-rail [data-device="{key(other)}"]').click()
    button(page,'保留草稿并切换').click()
    expect(page.locator('.machine-label')).to_contain_text(DEVICES[other]['name'])
    expect(page.locator('.data-state')).to_contain_text('尚未计算')
    page.locator(f'.device-rail [data-device="{key(kind)}"]').click()
    assert param(page,independent).input_value()=='1.2345'
    data=export_pair(page,save,label+'-records')
    rows=data['records']
    assert len(rows)==n and not rows[0]['valid'] and all(row['valid'] for row in rows[1:])
    assert rows[-1]['values']==rows[-2]['values'] and rows[-1]['sampleId']!=rows[-2]['sampleId']
    assert [r['input']['params'][independent] for r in rows[1:-1]]==points
    if kind=='sm':
        assert all(r['values']['speed']==1500 for r in rows)
        base=[r['values'] for r in rows[1:14]]
        assert min(base,key=lambda v:v['lineCurrent'])['field']==1.25
        assert base[7]['reactive']>0 and base[8]['reactive']<0
    result['records']=n
    result['references']=[rows[1]['values'],rows[-1]['values']]
    file=save(button(page,'保存项目'),label+'.emlab')
    result['projectBytes']=file.stat().st_size
    return result,file

def reopen(page,kind,file,results):
    page.locator('input[accept=".emlab"]').set_input_files(file)
    button(page,'确认打开').click()
    expect(page.locator('.machine-label')).to_contain_text(DEVICES[kind]['name'])
    tab(page,'lab')
    expect(button(page,'回看测点 '+str(results['records']))).to_have_count(1)
    variable=CONDITIONS[kind][0]
    assert param(page,variable).input_value()=='1.2345'
    button(page,'回看测点 2').click()
    expect(page.locator('.context .data-state')).to_contain_text('回看')
    tab(page,'electrical')
    assert float(param(page,variable).input_value())==CONDITIONS[kind][1][0]
    button(page,'退出回看').click()
    button(page,'放弃当前草稿').click()
    button(page,'计算与对照').press('Enter')
    page.locator('dialog[open] .ledger button').last.click()
    expect(button(page,'原始序列')).to_be_visible()
    results['reopened']=True

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--kind',choices=DEVICES)
    ap.add_argument('--rounds',type=int,default=1)
    ap.add_argument('--width',type=int,default=1366)
    ap.add_argument('--height',type=int,default=768)
    ap.add_argument('--software',action='store_true')
    args=ap.parse_args()
    mode='ortho' if args.software else 'webgl'
    session=OUT/('ui-'+uuid4().hex[:10])
    session.mkdir()
    print('Evidence',session,flush=True)
    results=[]
    with served() as base,sync_playwright() as p:
        browser=launch(p,args.software)
        for kind in ([args.kind] if args.kind else DEVICES):
            start=monotonic()
            errors=[]
            label=f'{mode}-{args.width}-{kind}'
            record={'kind':kind,'errors':errors}
            try:
                size={'width':args.width,'height':args.height}
                page=browser.new_page(viewport=size)
                observe(page,errors)
                page.goto(base,wait_until='networkidle')
                screen(page,f'{args.width}-library')
                result,file=exercise(page,kind,partial(download,page,session),args.rounds,f'{mode}-{args.width}')
                record.update(result)
                assert record['mode']==mode
                page.close()
                page=browser.new_page(viewport=size)
                observe(page,errors)
                page.goto(base,wait_until='networkidle')
                reopen(page,kind,file,record)
                record['status']='pass' if not errors else 'failed'
            except Exception as exc:
                import traceback
                traceback.print_exc()
                record['status']='failed'
                errors.append(str(exc))
                if not page.is_closed():
                    screen(page,label+'-failed')
                    (session/(label+'.txt')).write_text(page.locator('body').inner_text(),encoding='utf8')
            finally:
                page.close()
                record['seconds']=round(monotonic()-start,3)
                results.append(record)
                print(kind,record['status'],errors,record['seconds'],flush=True)
                (session/'summary.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf8')
        browser.close()
    if any(r['status']!='pass' for r in results):
        raise SystemExit(1)
if __name__=='__main__':
    main()
