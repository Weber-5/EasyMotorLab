"""Cross-check the deterministic examples against two numerical baselines."""
from pathlib import Path
import argparse
import ctypes as ct
import hashlib
import json
import math
import statistics
import time

import numpy as np
from scipy.sparse.linalg import factorized
from field import manufactured, make_sm, gap_metrics, square, MU0
from oracle import verify_series, read, BASE

FIX = BASE / "tests/fixtures"
OUT = BASE / "docs/evidence"


def femm_peak(sample):
    t, a = np.loadtxt(sample, delimiter=",", skiprows=1).T
    assert len(a)==720 and np.allclose(t,np.arange(720)/2)
    return 4j*np.mean(a*np.exp(-2j*np.deg2rad(t)))/.0715


def nodal_peak(mesh, az):
    x,y=mesh.xy.T
    idx=np.flatnonzero(abs(np.hypot(x,y)-.0715)<1e-10)
    assert len(idx)>=144
    return 4j*np.mean(az[idx]*np.exp(-2j*np.arctan2(y[idx],x[idx])))/.0715


def strip_check():
    values=np.loadtxt(FIX/"femm-strip-4.2.csv",skiprows=1,delimiter=",")
    assert values.shape==(9,4)
    x=values[:,0]/1000.
    factor=MU0*1e6
    a=0.5*factor*(.01**2-x**2)
    by=factor*x
    m=square(80,strip=True)
    az,err=m.solve()
    xy=m.xy
    aa=0.5*factor*(.01**2-xy[:,0]**2)
    res=dict(strip_sample_count=len(x), femm_az_abs=float(max(abs(a-values[:,1]))),
             femm_by_abs_T=float(max(abs(by-values[:,3]))),femm_bx_abs_T=float(max(abs(values[:,2]))),
             tri_az_abs=float(max(abs(az-aa))),relative_residual=err)
    assert res["femm_az_abs"]<1e-8 and res["femm_by_abs_T"]<3e-5 and res["tri_az_abs"]<1e-10
    return res


def native_b(lib, mesh, az):
    """Foreign call takes only contiguous validated arrays and returns a new B buffer."""
    f=lib.eml_recover_b
    dbl=np.ctypeslib.ndpointer(dtype=np.float64,flags=("C_CONTIGUOUS","ALIGNED"))
    ui=np.ctypeslib.ndpointer(dtype=np.uint32,flags=("C_CONTIGUOUS","ALIGNED"))
    f.argtypes=[ct.c_size_t,ct.c_size_t,dbl,ui,dbl,dbl]
    f.restype=ct.c_int
    n=len(mesh.tri)
    if mesh.tri.shape!=(n,3) or mesh.grad.shape!=(n,3,2) or az.shape!=(len(mesh.xy),):
        raise ValueError("Inconsistent TRI3 buffers")
    dest=np.empty((n,2))
    if f(len(az),n,az,mesh.tri,mesh.grad,dest):
        raise ValueError("Invalid triangle, nonfinite field or empty input")
    return dest


def timing(fn,n=30):
    fn()
    data=[]
    for _ in range(n):
        start=time.perf_counter_ns()
        fn()
        data.append((time.perf_counter_ns()-start)*1e-6)
    return dict(count=n, median_ms=round(statistics.median(data),5),
                p95_ms=round(float(np.percentile(data,95)),5))


def generate(native=None, extended=False):
    m=read("assets/machines/sm4/machine.json")
    peak=femm_peak(FIX/"femm-rotor-4.2.csv")
    results={"case":"sm.salient.4p","field_a":1.2,
             "oracle_max_abs_xy_delta":verify_series(),"strip":strip_check(),
             "manufactured":[manufactured(n) for n in (8,16,32,64)],
             "femm_peak_T":abs(peak),"meshes":[]}
    fine=FIX/"femm-rotor-fine-4.2.csv"
    if fine.is_file():
        results['femm_fine_peak_T']=abs(femm_peak(fine))
    for n in ([1,2,3,4,6] if extended else [1,2,3,4]):
        start=time.perf_counter()
        mesh=make_sm(m,n)
        a,resid=mesh.solve()
        b=mesh.recover(a)
        duration=(time.perf_counter()-start)*1000
        harmonic=nodal_peak(mesh,a)
        entry=dict(factor=n,nodes=len(a),triangles=len(b),
                   peak_T=abs(harmonic),relative_error=abs(abs(harmonic)/abs(peak)-1),
                   relative_residual=resid,max_raw_T=float(np.linalg.norm(b,axis=1).max()),
                   run_ms=round(duration,3),**gap_metrics(mesh,b))
        print(entry,flush=True)
        results["meshes"].append(entry)
        del mesh,a,b
    # Compare cold direct solves with a factorization cached for the same materials
    # and rotor position. Verify the same RHS before timing.
    mesh=make_sm(m,2)
    K,f,free=mesh.assemble()
    a,err=mesh.solve()
    solve=factorized(K.tocsc())
    cached=solve(f)
    results["cached_max_abs_Wb_m"]=float(max(abs(cached-a[free])))
    results["timing"]={"factor":2,"direct_includes_assembly":timing(mesh.solve,10),
                        "lu_reuse_only":timing(lambda:solve(f)),
                        "numpy_b":timing(lambda:mesh.recover(a))}
    if native:
        library=ct.CDLL(str(Path(native).resolve(strict=True)))
        native_result=native_b(library,mesh,a)
        results["native_max_abs_T"]=float(np.max(np.abs(native_result-mesh.recover(a))))
        assert results["native_max_abs_T"]<1e-10
        results["timing"]["c_b_ffi"]=timing(lambda:native_b(library,mesh,a))
    results["fixture_sha256"]={p.name:hashlib.sha256(p.read_bytes()).hexdigest()
                                for p in sorted(FIX.glob("femm-*.csv"))}
    return results


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--native", type=Path)
    ap.add_argument("--extended", action="store_true")
    ap.add_argument("--out",type=Path,default=BASE/"output/checks.json")
    args=ap.parse_args()
    results=generate(args.native,args.extended)
    args.out.parent.mkdir(exist_ok=True,parents=True)
    args.out.write_text(json.dumps(results,indent=2,allow_nan=False)+"\n",encoding="utf8")
    print(results["timing"])
