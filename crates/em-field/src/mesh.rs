use crate::{Error, Result, MU0};
use serde::Deserialize;

/// Structured cell plan. In Cartesian mode x and y are in mm. In polar mode x
/// is a closed turn in degrees and y is the vector of radii in mm. Every cell
/// has exactly one material index, including air, conductors and passive voids.
#[derive(Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grid {
    pub polar: bool,
    pub x: Vec<f64>,
    pub y: Vec<f64>,
    pub tags: Vec<u32>,
    pub mu: Vec<f64>,
    pub side_only: bool,
    pub angle_deg: f64,
    pub stack_mm: f64,
}

pub struct Mesh {
    pub xy: Vec<[f64; 2]>,
    pub tri: Vec<[u32; 3]>,
    pub tags: Vec<u32>,
    pub area: Vec<f64>,
    pub volumes: Vec<f64>, // cross-sectional areas of individual sides, m²
    pub dof: Vec<usize>,
    pub n: usize,
}

const FIXED: usize = usize::MAX;

// Label interior nodes before separators to keep the sparse factor small.
// The polar seam and common origin are separators of the entire rectangle.
fn order(
    indices: &mut [usize],
    stride: usize,
    x: usize,
    y: usize,
    w: usize,
    h: usize,
    next: &mut usize,
) {
    if w == 0 || h == 0 {
        return;
    }
    if w.max(h) < 7 || w.min(h) == 1 {
        for j in y..y + h {
            for i in x..x + w {
                indices[j * stride + i] = *next;
                *next += 1;
            }
        }
    } else if w >= h {
        let m = w / 2;
        order(indices, stride, x, y, m, h, next);
        order(indices, stride, x + m + 1, y, w - m - 1, h, next);
        order(indices, stride, x + m, y, 1, h, next);
    } else {
        let m = h / 2;
        order(indices, stride, x, y, w, m, next);
        order(indices, stride, x, y + m + 1, w, h - m - 1, next);
        order(indices, stride, x, y + m, w, 1, next);
    }
}

impl Grid {
    pub fn build(&self) -> Result<Mesh> {
        if !(self.stack_mm.is_finite() && self.stack_mm > 0.) {
            return Err(Error("叠厚必须为有限正值。"));
        }
        let ordered = |a: &[f64]| {
            a.len() >= 3
                && a.len() <= 8193
                && a.iter().all(|x| x.is_finite())
                && a.windows(2).all(|p| p[1] - p[0] > 1e-10)
        };
        if !ordered(&self.x) || !ordered(&self.y) || !self.angle_deg.is_finite() {
            return Err(Error("坐标必须有限且严格递增。"));
        }
        let (nx, ny) = (self.x.len() - 1, self.y.len() - 1);
        if nx * ny > 300_000
            || nx * ny != self.tags.len()
            || self.mu.len() > nx * ny
            || self.mu.iter().any(|m| !m.is_finite() || *m <= 0.)
            || self.tags.iter().any(|&id| id as usize >= self.mu.len())
        {
            return Err(Error("网格超出容量或存在未指定的材料。"));
        }
        if self.polar
            && (self.side_only
                || self.y[0] != 0.
                || self.x[0] != 0.
                || self.x[nx] != 360.
                || self.x.windows(2).any(|x| x[1] - x[0] >= 180.))
        {
            return Err(Error("极坐标网格必须覆盖完整圆盘，且外圆为零磁势。"));
        }
        let mut xy = Vec::new();
        let mut dof = Vec::new();
        let mut n = 0;
        if self.polar {
            xy.push([0., 0.]);
            let directions: Vec<_> = self.x[..nx]
                .iter()
                .map(|a| a.to_radians().sin_cos())
                .collect();
            for r in &self.y[1..] {
                xy.extend(
                    directions
                        .iter()
                        .map(|(s, c)| [r * c * 0.001, r * s * 0.001]),
                );
            }
            dof.resize(xy.len(), FIXED);
            order(&mut dof[1..], nx, 1, 0, nx - 1, ny - 1, &mut n);
            order(&mut dof[1..], nx, 0, 0, 1, ny - 1, &mut n);
            dof[0] = n;
            n += 1;
        } else {
            for y in &self.y {
                xy.extend(self.x.iter().map(|x| [x * 0.001, y * 0.001]));
            }
            dof.resize(xy.len(), FIXED);
            let margin = usize::from(!self.side_only);
            order(
                &mut dof,
                nx + 1,
                1,
                margin,
                nx - 1,
                ny + 1 - 2 * margin,
                &mut n,
            );
        }
        let mut mesh = Mesh {
            xy,
            dof,
            n,
            tri: Vec::with_capacity(nx * ny * 2),
            tags: Vec::with_capacity(nx * ny * 2),
            area: Vec::with_capacity(nx * ny * 2),
            volumes: vec![0.; self.mu.len()],
        };
        for j in 0..ny {
            for i in 0..nx {
                let tag = self.tags[j * nx + i];
                if self.polar {
                    let u = 1 + j * nx + i;
                    let v = 1 + j * nx + (i + 1) % nx;
                    if j == 0 {
                        mesh.add([0, u, v], tag)?;
                    } else {
                        mesh.add([u - nx, u, v], tag)?;
                        mesh.add([u - nx, v, v - nx], tag)?;
                    }
                } else {
                    let u = j * (nx + 1) + i;
                    mesh.add([u, u + 1, u + nx + 2], tag)?;
                    mesh.add([u, u + nx + 2, u + nx + 1], tag)?;
                }
            }
        }
        if mesh.volumes.contains(&0.) {
            return Err(Error("存在面积为零的区域。"));
        }
        Ok(mesh)
    }
}

impl Mesh {
    fn add(&mut self, t: [usize; 3], tag: u32) -> Result<()> {
        let [[x, y], [a, b], [c, d]] = t.map(|i| self.xy[i]);
        let area = ((a - x) * (d - y) - (b - y) * (c - x)) * 0.5;
        if !(area > 0. && area.is_finite()) {
            return Err(Error("网格单元方向错误或退化。"));
        }
        self.volumes[tag as usize] += area;
        self.tri.push(t.map(|i| i as u32));
        self.tags.push(tag);
        self.area.push(area);
        Ok(())
    }

    // Numerators of grad(N_i), so that Bx=dAz/dy and By=-dAz/dx.
    pub fn gradients(&self, e: usize) -> [[f64; 2]; 3] {
        let [[x, y], [a, b], [c, d]] = self.tri[e].map(|i| self.xy[i as usize]);
        [[b - d, c - a], [d - y, x - c], [y - b, a - x]]
    }

    /// K on the free nodes, upper triangle stored one column at a time.
    pub fn assemble(&self, mu: &[f64]) -> Vec<Vec<(usize, f64)>> {
        let mut k = vec![Vec::<(usize, f64)>::new(); self.n];
        for (e, t) in self.tri.iter().enumerate() {
            let g = self.gradients(e);
            let c = 0.25 / (self.area[e] * MU0 * mu[self.tags[e] as usize]);
            let ids = t.map(|i| self.dof[i as usize]);
            for (j, &col) in ids.iter().enumerate() {
                if col == FIXED {
                    continue;
                }
                for (i, &row) in ids.iter().enumerate() {
                    if row > col {
                        continue;
                    }
                    let v = c * (g[i][0] * g[j][0] + g[i][1] * g[j][1]);
                    // Origin fan can be very wide; repeated entries are
                    // accumulated during sparse elimination, never scanned here.
                    k[col].push((row, v));
                }
            }
        }
        k
    }
}
