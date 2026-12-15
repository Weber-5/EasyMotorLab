"""End-to-end release WebView2 timings. See docs/implementation.md for the predeclared limits."""
from argparse import ArgumentParser
from contextlib import contextmanager
from hashlib import sha256
import json
from math import ceil
from pathlib import Path
import platform
import shutil
from time import monotonic
from uuid import uuid4

from playwright.sync_api import sync_playwright
from desktop_support import desktop
from workbench_support import OUT, ROOT
from workbench_ui import key

# Start after the controls are in view. Two paints give Vue, the canvas render
# request and the compositor a chance to present the visual change. The timer
# and the observers are in the page. No Playwright transport time is subtracted
# from real pointer input.
INIT=r"""
() => {
  const q=s=>document.querySelector(s)
  const raf=()=>new Promise(done=>requestAnimationFrame(done))
  const painted=async()=>{await raf();await raf()}
  const until=async(predicate,reason)=>{
    const start=performance.now()
    while(!predicate()){
      if(performance.now()-start>10000)throw Error(reason+' timed out')
      await raf()
    }
  }
  const set=(key,v)=>{
    const input=q('#input-'+key)
    if(!input||input.disabled)throw Error('missing '+key)
    input.value=String(v)
    input.dispatchEvent(new Event('input',{bubbles:true}))
  }
  const button=label=>{
    const node=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===label || e.getAttribute('aria-label')===label)
    if(!node||node.disabled)throw Error('not available: '+label)
    return node
  }
  const change=async(key,v)=>{
    set(key,v)
    await until(()=>q('.context .primary'),'draft')
    q('.context .primary').click()
    await until(()=>!q('.context .primary')&&!q('.readout'),'commit')
    await painted()
  }
  const solve=async()=>{
    const node=button('计算磁场')
    const start=performance.now()
    node.click()
    await Promise.resolve()
    await until(()=>q('.magnetics .readout .chart')&&q('.magnetics footer').textContent.includes('残差'),'magnetics')
    await painted()
    const ms=performance.now()-start
    const text=q('.magnetics footer').innerText
    const residual=Number(text.match(/残差\s*([0-9.e+-]+)/i)?.[1])
    const peak=Number.parseFloat(q('.readout .compare strong')?.textContent)
    if(!(residual<=1e-8)||!Number.isFinite(peak))throw Error('invalid result: '+text)
    return {ms,residual,peak,reused:text.includes('复用分解')}
  }
  window.benchmark={q,raf,painted,until,set,button,change,solve}
}
"""

ENTER=r"""
async key=>{
  const {q,raf,painted,until}=benchmark
  const entry=q('.entry[data-device="'+key+'"]')
  let start=performance.now()
  if(entry)entry.click()
  else q('[data-view=assembly]').click()
  await until(()=>q('canvas[data-ready=true]'),'assembly')
  await painted()
  const load=performance.now()-start
  const canvas=q('.assembly canvas')
  const gl=canvas.getContext('webgl2')
  const ext=gl?.getExtension('WEBGL_debug_renderer_info')
  if(!gl)throw Error('hardware WebGL not available')
  const renderer=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)
  if(canvas.dataset.explode!=='0.75')throw Error('unexpected initial position')
  const frames=[]
  let t=await raf()
  for(let i=0;i<12;i++){
    canvas.dispatchEvent(new KeyboardEvent('keydown',{key:i%2?'ArrowRight':'ArrowLeft',bubbles:true}))
    await Promise.resolve()
    const next=await raf()
    frames.push(next-t)
    t=next
  }
  await painted()
  const box=canvas.getBoundingClientRect()
  const x=box.left+.43*box.width,y=box.top+.46*box.height
  window.measurePick=new Promise(resolve=>{
    canvas.addEventListener('pointerdown',()=>{
      const t=performance.now()
      const check=()=>{
        const node=q('.current [data-part]')
        if(node&&q('.leader'))requestAnimationFrame(()=>resolve({ms:performance.now()-t,part:node.dataset.part}))
        else if(performance.now()-t>3500)resolve({ms:null,part:null})
        else requestAnimationFrame(check)
      }
      requestAnimationFrame(check)
    },{once:true})
  })
  return {load,renderer,x,y,frames,canvas:[box.width,box.height],viewport:[innerWidth,innerHeight,devicePixelRatio]}
}
"""

FINISH=r"""
async mode=>{
  const {q,painted,until,button,set,solve,change}=benchmark
  const pick=await window.measurePick
  if(!pick.part)throw Error('no visual pick')
  button('清除选择').click()
  await painted()
  q('[data-view=field]').click()
  await until(()=>q('#input-boreR'),'field parameters')
  const input=q('#input-boreR')
  input.closest('details').open=true
  input.scrollIntoView({block:'center'})
  await painted()
  const start=performance.now()
  set('boreR',72.1)
  await Promise.resolve()
  await until(()=>q('.metrics')&&q('.metrics').innerText.includes('1.1 mm'),'validated preview')
  await painted()
  const preview=performance.now()-start
  q('[aria-label="放弃当前草稿"]').click()
  await painted()
  const measure=async(reuse)=>{
    if(mode==='warm'){
      if(!reuse){
        await change('angleDeg',1)
        await solve()
        await change('angleDeg',0)
      }else{
        await change('sourceField',1.1)
        await solve()
        await change('sourceField',1.2)
      }
    }
    const res=await solve()
    if(res.reused!==reuse || Math.abs(res.peak-0.551808)>.00000051)
      throw Error('different field definition or operator: '+JSON.stringify(res))
    return res
  }
  const results={preview,pick}
  const order=mode==='warm'?(window.warmCount%2?[true,false]:[false,true]):[false]
  for(const reuse of order)results[reuse?'reuse':'full']=await measure(reuse)
  window.warmCount=(window.warmCount||0)+1
  return results
}
"""

def stats(data):
    if not data:return {}
    s=sorted(data)
    return dict(n=len(s),p50=round(s[ceil(len(s)*.5)-1],3),p95=round(s[ceil(len(s)*.95)-1],3),max=round(s[-1],3))

def aggregate(rows):
    out={}
    for mode in ('cold','warm'):
        good=[row for row in rows if not row['errors'] and row['mode']==mode]
        out[mode]={
            'failed':sum(1 for row in rows if row['mode']==mode and row['errors']),
            'launch':stats([r['launch'] for r in good if 'launch' in r]),
            'load':stats([r['load'] for r in good]),
            'rotation':stats([v for r in good for v in r['frames']]),
            'pick':stats([r['pick']['ms'] for r in good]),
            'draft':stats([r['preview'] for r in good]),
            'field':stats([r['full']['ms'] for r in good]),
            'reuse':stats([r['reuse']['ms'] for r in good if 'reuse' in r]),
        }
    return out

def setup(page,ctx):
    ctx.set_offline(True)
    # Exactly the same CSS viewport and raster density for all instances.
    session=ctx.new_cdp_session(page)
    session.send('Emulation.setDeviceMetricsOverride',{'width':1366,'height':768,'deviceScaleFactor':1,'mobile':False})
    page.evaluate(INIT)
    page.locator('.entry').first.wait_for()

def measure(page,row):
    row.update(page.evaluate(ENTER,key('sm')))
    page.mouse.click(row['x'],row['y'])
    row.update(page.evaluate(FINISH,row['mode']))

def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('--exe',type=Path,default=ROOT/'apps/workbench/src-tauri/target/release/EasyMotorLab.exe')
    parser.add_argument('--count',type=int,default=30)
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    if not 1<=args.count<=100:parser.error('count outside test limits')
    out=OUT/('timings-'+uuid4().hex[:10])
    out.mkdir()
    file=out/'results.json' if args.output is None else args.output
    print('Evidence',file,flush=True)
    rows=[]
    exe=args.exe.resolve(strict=True)
    if not exe.is_relative_to(ROOT) or exe.name!='EasyMotorLab.exe':
        raise ValueError('Test the application built in this checkout.')
    info={'scope':'Windows WebView2 release, offline; cold process/profile and warm UI; 12 rotation frame intervals per sample',
          'platform':platform.version(),'cpu':'i7-14650HX','ramGiB':16,'count':args.count,
          'binarySHA256':sha256(exe.read_bytes()).hexdigest(),'raw':rows,'units':'ms'}
    def record(row):
        rows.append(row)
        info['summary']=aggregate(rows)
        print(row['mode'],row['index'],row['errors'],row.get('full'),flush=True)
        file.write_text(json.dumps(info,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    with sync_playwright() as p:
        for i in range(args.count):
            errors=[]
            row={'mode':'cold','index':i+1,'errors':errors}
            try:
                start=monotonic()
                with desktop(p,exe,out/str(i),errors) as (_,ctx,page):
                    info['webview2']=ctx.browser.version
                    row['launch']=1000*(monotonic()-start)
                    setup(page,ctx)
                    measure(page,row)
            except Exception as exc:
                errors.append(str(exc).splitlines()[0])
            record(row)
            if len(rows)>=2 and all(r['errors'] for r in rows[-2:]):
                raise SystemExit('Repeated measurement failure')
        errors=[]
        with desktop(p,exe,out/'warm',errors) as (_,ctx,page):
            setup(page,ctx)
            for _ in range(3):measure(page,{'mode':'warm'})
            for i in range(args.count):
                row={'mode':'warm','index':i+1,'errors':[]}
                try:measure(page,row)
                except Exception as exc:errors.append(str(exc).splitlines()[0])
                row['errors']=errors.copy()
                errors.clear()
                record(row)
    print(json.dumps(info['summary']))
    if any(row['errors'] for row in rows):raise SystemExit(1)
if __name__=='__main__':
    main()
