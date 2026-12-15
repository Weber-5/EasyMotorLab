"""Emit one self-contained FEMM input, with true arcs instead of the polar TRI3 mesh.
No old-project code or material libraries required. Run via run_femm.ps1 -Case rotor.
"""
import json
import math
from pathlib import Path
import sys

root=Path(__file__).resolve().parents[2]
model=json.loads((root/'assets/machines/sm4/machine.json').read_text(encoding='utf8'))
g, h, w, mu=(model[k] for k in ("geometry_mm","angles_deg","winding","material"))
assert (w["poles"],w["slots"])==(4,36)
fine="--fine" in sys.argv
arc_step=.25 if fine else .5
commands=[]
emit=commands.append
coords=set()


def xy(r,theta):
    a=math.radians(theta%360)
    return round(r*math.cos(a),9),round(r*math.sin(a),9)


def loc(r,theta,node=False):
    p=xy(r,theta)
    s="%s,%s" % p
    if node and p not in coords:
        emit(f"mi_addnode({s})")
        coords.add(p)
    return s


def arc(r,a,b,zero=False):
    assert 0 < b-a <= 180
    emit(f"mi_addarc({loc(r,a,True)},{loc(r,b,True)},{b-a},{arc_step})")
    if zero:
        emit(f"mi_selectarcsegment({loc(r,(a+b)/2)})")
        emit(f'mi_setarcsegmentprop({arc_step},"ZeroA",0,0)')
        emit("mi_clearselected()")


def line(theta,x,y):
    emit(f"mi_addsegment({loc(x,theta,True)},{loc(y,theta,True)})")


def region(r,a,material,step):
    point=loc(r,a)
    step=round(step*.65,5) if fine else step
    emit(f"mi_addblocklabel({point})")
    emit(f"mi_selectlabel({point})")
    emit(f'mi_setblockprop("{material}",0,{step},"",0,0,1)')
    emit("mi_clearselected()")


emit('newdocument(0)')
emit(f'mi_probdef(0,"millimeters","planar",1.e-10,{g["stack"]},28)')
emit('mi_addboundprop("ZeroA",0,0,0,0,0,0,0,0,0)')
rn,ri,ro,rs,rp,rb,rt,ry=(g[k] for k in ('rotor_yoke_r','coil_inner_r','coil_outer_r',
    'pole_stem_r','pole_shoe_r','stator_bore_r','slot_end_r','stator_outer_r'))
d,p,k,z=(h[t] for t in ('neck_half','shoe_half','coil_outer','slot_half'))
current_density=1.2*w['turns_per_pole']/(.5*(ro**2-ri**2)*math.radians(k-d))
for name,mur,J in [
 ('Core',mu['steel_mu_r'],0),('Shaft',mu['shaft_mu_r'],0),('AirGap',1,0),
 ('CoilPlus',1,current_density),('CoilMinus',1,-current_density)]:
    emit(f'mi_addmaterial("{name}",{mur},{mur},0,{J:.12f},0,0,0,1,0,0,0)')
for i in range(4):
    a=i*90
    arc(g["shaft_r"],a,a+90)
    arc(ry,a,a+90,True)
    arc(rn,a+d,a+90-d)
    arc(rp,a-p,a+p)
    for side in [-1,1]:
        for r0,r1 in [(rn,ri),(ri,ro),(ro,rs)]:
            line(a+side*d,r0,r1)
        arc(rs,*sorted([a+side*d,a+side*p]))
        line(a+side*p,rs,rp)
        for r in [ri,ro]:
            arc(r,*sorted([a+side*d,a+side*k]))
        line(a+side*k,ri,ro)
        region((ri+ro)/2,a+side*(d+k)/2,"CoilPlus" if ((-1)**i)*side>0 else "CoilMinus",.7)
for i in range(36):
    a=i*10
    arc(rt,a-z,a+z)
    arc(rb,a+z,a+10-z)
    for side in [-1,1]:
        line(a+side*z,rb,rt)
region(0,0,"Shaft",.8)
region(22,0,"Core",.75)
region(103,0,"Core",.75)
region((rp+rb)/2,0,"AirGap",.42)
emit('mi_saveas(EML_DIR.."rotor.fem")')
emit('mi_analyze(1)')
emit('mi_loadsolution()')
emit('out=openfile(EML_DIR.."rotor.csv","w")')
emit('write(out,"angle_deg,az_Wb_per_m\\n")')
for i in range(720):
    emit(f'a=mo_getpointvalues({loc((rb+rp)/2,i/2)})')
    emit(f'write(out,"{i/2},",a,"\\n")')
emit('closefile(out)')
emit('mo_close()')
emit('mi_close()')
emit('quit()')
Path(sys.argv[1]).write_text("\n".join(commands)+"\n",encoding="ascii")
