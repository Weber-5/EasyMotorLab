"""Run from the repository with the workbench Vite server running locally.
Collect CPU FEM timings separately from UI frame timings. Requires Playwright.
"""
from pathlib import Path
import argparse
import hashlib
import json
import math
import platform
import subprocess
from datetime import datetime, timezone

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "apps/workbench"
MEASURE = r"""async () => {
  const {builtins,initialInput} = await import('/src/domain/catalog.ts')
  const {samplePath,defaultPath,radialPeak} = await import('/src/field/sampling.ts')
  const machine = builtins().find(m => m.kind === 'sm')
  const original = initialInput(machine)
  const create = () => new Worker('/src/runtime/compute.worker.ts?worker_file&type=module',{type:'module'})
  let id = 0
  const solve = (worker,patch={}) => new Promise((resolve,reject)=>{
    const input={...original,params:{...original.params,...patch}}
    let field
    const timer=setTimeout(()=>reject(new Error('Timeout')),15000)
    worker.onerror=worker.onmessageerror=()=>{clearTimeout(timer);reject(new Error('Worker load or messaging failure'))}
    worker.onmessage=({data})=>{
      if(data.id!==id)return
      if(data.frame)field=data.frame
      if(data.event?.type==='failure'){clearTimeout(timer);reject(new Error(data.event.error.code))}
      if(data.event?.type==='success'){clearTimeout(timer);resolve(field)}
    }
    worker.postMessage({id:++id,kind:machine.kind,family:machine.family,snapshot:{input,analysis:'field'}})
  })
  const worker=create(), records=[]
  const gl=document.createElement('canvas').getContext('webgl')
  const debug=gl?.getExtension('WEBGL_debug_renderer_info')
  const renderer=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null
  const env={renderer,cores:navigator.hardwareConcurrency,scale:devicePixelRatio,width:innerWidth,height:innerHeight}
  const stimulus={sourceField:1.2,sourceA:0,sourceB:0,sourceC:0,refinement:2,angleDeg:0}
  const control={...stimulus,sourceField:1.1}
  try{
    for(let i=0;i<5;i++)await solve(worker,i%2?stimulus:control)
    for(let trial=1;trial<=30;trial++){
      const modes=trial%2?['cold','full','reuse']:['cold','reuse','full']
      let reference
      for(const mode of modes){
        let fresh
        const row={trial,mode,ok:false}
        try {
          if(mode!=='cold')await solve(worker,mode==='full'?{...control,angleDeg:1}:control)
          const start=performance.now()
          if(mode==='cold')fresh=create()
          const f=await solve(fresh??worker,stimulus)
          const path=defaultPath(f,original.params)
          const samples=samplePath(f,path)
          const ms=performance.now()-start
          if(!samples.every(p=>Number.isFinite(p.value)))throw new Error('Missing point')
          if(mode==='cold')reference=samples
          if(!reference)throw new Error('Missing unpaired cold sample')
          const delta=Math.max(...samples.map((s,i)=>Math.abs(s.value-reference[i].value)))
          const peak=radialPeak(samples,path,original.params.poles/2)
          const ok=f.reused===(mode==='reuse') && f.residual<=1e-8 && delta<=1e-8 &&
            f.tags.length===38880 && samples.length===288
          Object.assign(row,{ms:Number(ms.toFixed(3)),peakT:peak,residual:f.residual,reused:f.reused,maxAbsDeltaT:delta,ok})
        }catch(e){row.error=e.message}
        finally{fresh?.terminate();records.push(row)}
      }
    }
  }finally{worker.terminate()}
  return {env,records,params:original.params,windings:original.windings.map(({id,sign,turns})=>({id,sign,turns}))}
}"""


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(args):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="msedge", headless=True)
        page = browser.new_page(viewport={"width": 1366, "height": 768}, device_scale_factor=1)
        page.route("**/field-bench-host", lambda route: route.fulfill(
            content_type="text/html", body="<!doctype html><title>Field benchmark</title>"))
        page.goto(f"http://127.0.0.1:{args.port}/field-bench-host")
        output = page.evaluate(MEASURE)
        output["env"]["edge"] = browser.version
        browser.close()
    output["timestampUtc"] = datetime.now(timezone.utc).isoformat()
    output["env"].update({
        "os": platform.platform(),
        "cpu": subprocess.check_output([
            "powershell.exe", "-NoProfile", "-Command",
            "(Get-CimInstance Win32_Processor).Name"], text=True).strip(),
        "rust": subprocess.check_output(["rustc", "-V"], text=True).strip(),
        "version": json.loads((APP / "package.json").read_text(encoding="utf-8"))["version"],
    })
    paths = [APP / "src/generated/em_field.wasm", APP / "src/runtime/compute.worker.ts",
             *(APP / "src/field").glob("*.ts"), *(ROOT / "crates/em-field/src").glob("*.rs")]
    output["sha256"] = {p.relative_to(ROOT).as_posix(): sha(p) for p in sorted(paths)}
    output["scope"] = "Worker creation or request through TRI3 transfer and 288-point main-thread Br sampling, excluding display"
    output["summary"] = {}
    for mode in ["cold", "full", "reuse"]:
        rows = [r for r in output["records"] if r["mode"] == mode]
        times = sorted(r["ms"] for r in rows if "ms" in r)
        entry = {"count": len(rows), "failed": sum(not r["ok"] for r in rows)}
        if len(times) == len(rows):
            for q in [50, 95]:
                entry[f"p{q}ms"] = times[math.ceil(len(times) * q / 100) - 1]
        output["summary"][mode] = entry
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(output["summary"])
    if any(not r["ok"] for r in output["records"]):
        raise SystemExit("Failed samples retained in output")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=5173)
    parser.add_argument("--out", type=Path, default=ROOT / "output/field-worker.json")
    run(parser.parse_args())
