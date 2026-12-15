"""Static 2-D magnetics prototype (SI, homogeneous linear materials, P1, full circle).
Only a rotor field excitation is applied: a separate experiment from the loaded motor.
"""
from dataclasses import dataclass
import math
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve

MU0 = 4e-7 * math.pi


@dataclass
class Mesh:
    xy: np.ndarray
    tri: np.ndarray
    zero: np.ndarray
    mu_r: np.ndarray
    jz: np.ndarray
    tags: np.ndarray

    def __post_init__(self):
        self.tri = np.ascontiguousarray(self.tri, dtype=np.uint32)
        a, b, c = np.moveaxis(self.xy[self.tri], 1, 0)
        twice = (b[:, 0]-a[:, 0])*(c[:, 1]-a[:, 1])-(c[:, 0]-a[:, 0])*(b[:, 1]-a[:, 1])
        if not np.all(twice > 0) or not np.all(self.mu_r > 0):
            raise ValueError("All P1 elements must be CCW with positive permeability")
        self.area = twice/2
        # grad N0 = [(y1-y2), (x2-x1)] / twice area; cyclic for N1,N2.
        d = np.stack([b-c, c-a, a-b], axis=1)
        self.grad = np.ascontiguousarray(np.stack([d[:, :, 1], -d[:, :, 0]], axis=-1)
                                          / twice[:, None, None])

    def assemble(self):
        k = np.einsum("eik,ejk->eij", self.grad, self.grad)
        k *= (self.area / (MU0*self.mu_r))[:, None, None]
        i = np.repeat(self.tri, 3, axis=1).ravel()
        j = np.tile(self.tri, (1, 3)).ravel()
        n = len(self.xy)
        system = coo_matrix((k.ravel(), (i, j)), shape=(n, n)).tocsr()
        # Piecewise constant Jz yields F_i=Jz*area/3 per node of a triangle.
        force = np.bincount(self.tri.ravel(), np.repeat(self.area*self.jz/3, 3), minlength=n)
        free = np.flatnonzero(~self.zero)
        return system[free, :][:, free], force[free], free

    def solve(self):
        matrix, rhs, free = self.assemble()
        a = np.zeros(len(self.xy))
        a[free] = spsolve(matrix, rhs)
        err = np.linalg.norm(matrix @ a[free] - rhs) / max(1e-30, np.linalg.norm(rhs))
        if not np.isfinite(err) or err > 1e-8:
            raise ArithmeticError("FIELD_RESIDUAL_FAILED")
        return a, float(err)

    def recover(self, a):
        da = np.einsum("ei,eik->ek", a[self.tri], self.grad)
        return np.column_stack([da[:, 1], -da[:, 0]])


def square(n, strip=False):
    x = np.linspace(-0.01, 0.01, n+1) if strip else np.linspace(0., 1., n+1)
    xx, yy = np.meshgrid(x, x)
    xy = np.column_stack([xx.ravel(), yy.ravel()])
    bl = np.arange(len(xy)).reshape(xx.shape)[:-1, :-1].ravel()
    tr = bl + n + 2
    tri = np.vstack([np.column_stack([bl, bl+1, tr]), np.column_stack([bl, tr, tr-1])])
    zero = np.isin(xy[:, 0], x[[0, -1]])
    if strip:
        jz = np.full(len(tri), 1e6)
    else:
        zero |= np.isin(xy[:, 1], x[[0, -1]])
        cx, cy = xy[tri].mean(axis=1).T
        jz = 2*math.pi**2*np.sin(math.pi*cx)*np.sin(math.pi*cy) / MU0
    return Mesh(xy, tri, zero, np.ones(len(tri)), jz, np.zeros(len(tri)))


def manufactured(n):
    """A=sin(pi x)sin(pi y), unit square. Three-point triangle quadrature for L2."""
    m = square(n)
    a, residual = m.solve()
    b = m.recover(a)
    a2, b2 = 0., 0.
    for weight in np.array([[4, 1, 1], [1, 4, 1], [1, 1, 4]]) / 6.:
        x, y = np.einsum("eik,i->ke", m.xy[m.tri], weight)*np.pi
        az = np.sin(x)*np.sin(y)
        flux = np.column_stack([np.pi*np.sin(x)*np.cos(y), -np.pi*np.cos(x)*np.sin(y)])
        a2 += m.area @ ((az - a[m.tri] @ weight)**2) / 3
        b2 += m.area @ np.sum((b-flux)**2, axis=1) / 3
    return dict(n=n, az_l2=math.sqrt(a2), b_l2=math.sqrt(b2), residual=residual)


def make_sm(m, refine=1, field_a=1.2):
    """Piecewise polar mesh. Region identities are determined by the cell, not graphics colors."""
    g, w, h, mu = (m[key] for key in ("geometry_mm","winding","angles_deg","material"))
    if (w["poles"],w["slots"],w["phases"]) != (4,36,3) or refine not in [1,2,3,4,6]:
        raise ValueError("Only the 36-slot, four-pole reference is supported")
    if not (0 < h["neck_half"] < h["coil_outer"] < h["shoe_half"] < 45
            and 0 < h["slot_half"] < 5):
        raise ValueError("Invalid angular spans")
    if any(not math.isclose(v/2.5,round(v/2.5)) for v in h.values()):
        raise ValueError("Angles must align with 2.5-degree sectors for this mesh family")
    names = ["shaft_r","rotor_yoke_r","coil_inner_r","coil_outer_r","pole_stem_r",
             "pole_shoe_r","stator_bore_r","slot_end_r","stator_outer_r"]
    edge = [0]+[g[k] for k in names]
    if min(np.diff(edge)) <= 0 or not math.isfinite(field_a):
        raise ValueError("Invalid radial clearance or current")
    radii=[]
    for lo,hi,count in zip(edge,edge[1:],[3,5,1,8,1,4,2,6,4]):
        radii.extend(np.linspace(lo,hi,count*refine+1)[1:])
    nr,nt=len(radii),144*refine
    th=np.arange(nt)*(2*np.pi/nt)
    rings=np.asarray(radii)[:,None,None]*np.stack([np.cos(th), np.sin(th)],axis=1)/1000
    xy=np.vstack([[[0.,0.]],rings.reshape(-1,2)])
    ix=np.arange(nt*nr).reshape(nr,nt)+1
    after=np.roll(ix,-1,axis=1)
    core=np.column_stack([np.zeros(nt,dtype=int),ix[0],after[0]])
    # Both halves of each annular cell carry the same material and source.
    u,v,z,t=(arr.ravel() for arr in (ix[:-1],ix[1:],after[1:],after[:-1]))
    tri=np.vstack([core,np.column_stack([u,v,z]),np.column_stack([u,z,t])])
    rmid=(np.array(radii)+np.r_[0.,radii[:-1]])/2.
    r=np.repeat(np.r_[rmid,rmid[1:]],nt)
    deg=np.tile((np.arange(nt)+.5)*360/nt,2*nr-1)
    theta=(deg+45)%90-45
    pole=np.floor((deg+45)/90).astype(int)%4
    slot=(deg+5)%10-5
    neck=(abs(theta)<h["neck_half"])&(r<g["pole_stem_r"])
    shoe=(abs(theta)<h["shoe_half"])&(r>=g["pole_stem_r"])&(r<g["pole_shoe_r"])
    gap=(r>g["pole_shoe_r"])&(r<g["stator_bore_r"])
    slots=(r>g["stator_bore_r"])&(r<g["slot_end_r"])&(abs(slot)<h["slot_half"])
    coil=(r>g["coil_inner_r"])&(r<g["coil_outer_r"])&(abs(theta)>h["neck_half"])&(abs(theta)<h["coil_outer"])
    tags=np.full(len(tri),"air",dtype="<U20")
    tags[(r < g["rotor_yoke_r"]) | neck | shoe]="rotor.core"
    tags[r<g["shaft_r"]]="rotor.shaft"
    tags[r>g["stator_bore_r"]]="stator.core"
    tags[slots]="stator.armature"
    tags[gap]="gap"
    tags[coil]="rotor.field"
    mu_r=np.full(len(tri),float(mu["nonmagnetic_mu_r"]))
    mu_r[np.isin(tags,["rotor.core","stator.core"])]=mu["steel_mu_r"]
    mu_r[tags=="rotor.shaft"]=mu["shaft_mu_r"]
    fixed=np.zeros(len(xy),dtype=bool)
    fixed[ix[-1]]=True
    mesh=Mesh(xy,tri,fixed,mu_r,np.zeros(len(tri)),tags)
    for p in range(4):
        for side in [-1,1]:
            use=coil&(pole==p)&(side*theta>0)
            area=mesh.area[use].sum()
            if area<=0:
                raise ValueError("Empty field winding")
            mesh.jz[use]=field_a*w["turns_per_pole"]*side*(-1)**p/area
    return mesh


def gap_metrics(mesh,b):
    """Area-weighted radial fundamental through the gap, full mechanical turn."""
    use=mesh.tags=="gap"
    centers=mesh.xy[mesh.tri[use]].mean(axis=1)
    theta=np.arctan2(centers[:,1],centers[:,0])
    bn=np.sum(b[use]*centers,axis=1)/np.linalg.norm(centers,axis=1)
    weights=mesh.area[use]
    harmonic=2*np.sum(weights*bn*np.exp(-2j*theta))/weights.sum()
    return dict(gap_b1_peak_T=float(abs(harmonic)),gap_b1_phase_rad=float(np.angle(harmonic)),
                imbalance_T=float(np.average(bn,weights=weights)))
