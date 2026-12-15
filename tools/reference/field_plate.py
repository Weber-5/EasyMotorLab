"""Plot real TRI3 fields, plus the independent FEMM mid-gap traversal."""
import os
from pathlib import Path
import json
import math
import numpy as np
from field import make_sm
from checks import nodal_peak, femm_peak, FIX, read, BASE
os.environ.setdefault("MPLCONFIGDIR",str(BASE/".local/matplotlib"))
import matplotlib as mpl
mpl.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from matplotlib.tri import Triangulation
from matplotlib.colors import LinearSegmentedColormap

FIG=BASE/"docs/figures/engineering"
FIG.mkdir(exist_ok=True,parents=True)
ink="#162e50"
muted="#495e79"
blue="#1859be"
amber="#b85112"


def differential(a):
    return (np.roll(a,-1)-np.roll(a,1))/(2*.0715*2*math.pi/len(a))


def interface_edges(mesh):
    e=np.concatenate([mesh.tri[:,(0,1)],mesh.tri[:,(1,2)],mesh.tri[:,(2,0)]])
    tags=np.tile(mesh.tags,3)
    e.sort(axis=1)
    order=np.lexsort((e[:,1],e[:,0]))
    e,tags=e[order],tags[order]
    match=np.all(e[:-1]==e[1:],axis=1)
    use=np.r_[match & (tags[:-1]!=tags[1:]),False] | ~(np.r_[match,False]|np.r_[False,match])
    return mesh.xy[e[use]]*1000


def render():
    mach=read("assets/machines/sm4/machine.json")
    mesh=make_sm(mach,6)
    a,err=mesh.solve()
    b=mesh.recover(a)
    peak=abs(nodal_peak(mesh,a))
    ref=FIX/'femm-rotor-fine-4.2.csv'
    ref_peak=abs(femm_peak(ref))
    # Separate the physical magnitude from the plotting cap.
    magnitude=np.linalg.norm(b,axis=1)
    cap=2.
    area_fraction=mesh.area[magnitude>cap].sum()/mesh.area.sum()
    print("Area with |B| > 2T",area_fraction)
    mpl.rcParams.update({"font.family":"sans-serif","font.sans-serif":["Microsoft YaHei","Noto Sans CJK SC",
        "WenQuanYi Zen Hei","Noto Sans SC","DejaVu Sans"],"font.size":11,"axes.unicode_minus":False,
        "text.color":ink,"axes.labelcolor":muted,"xtick.color":muted,"ytick.color":muted})
    fig=plt.figure(figsize=(12.6,6.35),facecolor="white")
    ax=fig.add_axes([.01,.102,.447,.807])
    ax.set_aspect('equal')
    t=Triangulation(mesh.xy[:,0]*1000,mesh.xy[:,1]*1000,mesh.tri)
    cmap=LinearSegmentedColormap.from_list('eml',
        ['#182450','#1f59af','#00a4c2','#20c693','#c3de63','#ffe17c','#f69342','#c64621'])
    pic=ax.tripcolor(t,facecolors=magnitude,cmap=cmap,vmin=0,vmax=cap,
                     shading='flat',edgecolors='none',antialiased=False)
    ax.tricontour(t,a,levels=np.linspace(a.min(),a.max(),38)[1:-1],
                  colors=["#f5fbff"],linewidths=.6,linestyles='solid',alpha=.93)
    ax.add_collection(LineCollection(interface_edges(mesh),color="#0e244c",linewidth=.5))
    ax.set(xlim=(-116,116),ylim=(-116,116))
    ax.axis('off')
    for x,y,s in [(0,46,"S"),(0,-46,"S"),(46,0,"N"),(-46,0,"N")]:
        ax.text(x,y,s,color=ink,fontsize=10,fontweight='bold',ha='center',va='center',
                bbox=dict(boxstyle="circle,pad=.24",fc="white",ec="none",alpha=.92))
    cb=fig.colorbar(pic,cax=fig.add_axes([.069,.083,.32,.022]),orientation="horizontal",extend="max",ticks=[0,.5,1,1.5,2])
    cb.outline.set_visible(False)
    cb.ax.tick_params(labelsize=10,length=3)
    fig.text(.028,.945,"A   磁通密度 |B| 与等磁矢势线",fontsize=14,weight="bold")
    fig.text(.513,.945,"B   气隙中线的径向磁密",fontsize=14,weight="bold")
    fig.text(.405,.079,"T",color=muted)
    ref_deg,ref_a=np.loadtxt(ref,skiprows=1,delimiter=',').T
    r=np.linalg.norm(mesh.xy,axis=1)
    idx=np.flatnonzero(abs(r-.0715)<1e-10)
    deg=np.arange(len(idx))*360/len(idx)
    plot=fig.add_axes([.558,.36,.403,.496])
    plot.plot(deg,differential(a[idx]),lw=1.4,color=blue,label="TRI3")
    plot.plot(ref_deg,differential(ref_a),lw=1.05,ls='--',color=amber,label="FEMM")
    plot.axhline(0,color=muted,lw=.75)
    plot.set_xlim(0,360)
    plot.set_xticks([0,90,180,270,360])
    plot.set_ylabel("Br  /  T")
    plot.set_xlabel("机械角  /  °")
    plot.set_ylim(-1.01,1.01)
    for sp in ["top","right","left","bottom"]:
        plot.spines[sp].set_visible(False)
    plot.grid(True,color="#dfe6ee",linewidth=.6)
    plot.tick_params(length=0,pad=5)
    plot.legend(loc="upper right",frameon=True,framealpha=.98,ncol=2,fontsize=9,edgecolor='none')
    for x,txt,val in [(.519,"TRI3  基波峰值",f"{peak:.4f} T"),(.691,"FEMM  加密",f"{ref_peak:.4f} T"),
                      (.86,"相对差",f"{abs(peak/ref_peak-1)*100:.2f}%")]:
        fig.text(x,.17,txt,color=muted,fontsize=10)
        fig.text(x,.104,val,fontsize=17,color=blue,weight="bold")
    fig.text(.515,.032,"四极，直流励磁 1.20 A，定子电流为零。色标上端截断。",fontsize=10,color=muted)
    fig.savefig(FIG/"sm4-field.png",dpi=156)
    plt.close(fig)
    info={"field_a":1.2,"stator_current_a":0,"refinement":6,"nodes":len(a),
          "triangles":len(b),"linear_material":True,"angle_deg":0,"harmonic_order":2,
          "radius_mm":71.5,"peak_T":peak,"femm_fine_T":ref_peak,"display_cap_T":2.,
          "area_above_cap":float(area_fraction),"residual":err}
    (BASE/'cases/sm4-field.json').write_text(json.dumps(info,indent=2)+"\n",encoding="utf-8")


if __name__=="__main__":
    render()
