//! Linear magnetostatics on structured polar or Cartesian P1 meshes.
//! External dimensions are mm or degrees, internal coordinates are SI.
mod factor;
mod mesh;
#[cfg(target_arch = "wasm32")]
mod wasm;

use factor::{Factor, Upper};
pub use mesh::{Grid, Mesh};
const MU0: f64 = 4e-7 * std::f64::consts::PI;

#[derive(Debug)]
pub struct Error(pub &'static str);
pub type Result<T> = std::result::Result<T, Error>;

struct Prepared {
    grid: Grid,
    mesh: Mesh,
    k: Upper,
    factor: Factor,
}

#[derive(Default)]
pub struct Engine {
    prepared: Option<Prepared>,
}

pub struct Solution {
    pub az: Vec<f64>,
    pub b: Vec<[f64; 2]>,
    pub currents: Vec<f64>,
    pub reused: bool,
    pub residual: f64,
}

impl Engine {
    pub fn mesh(&self) -> Option<&Mesh> {
        self.prepared.as_ref().map(|p| &p.mesh)
    }

    pub fn solve(&mut self, grid: &Grid, currents: &[f64]) -> Result<Solution> {
        self.run(grid, currents, |_| {})
    }

    pub fn run(
        &mut self,
        grid: &Grid,
        currents: &[f64],
        mut stage: impl FnMut(u32),
    ) -> Result<Solution> {
        if currents.len() != grid.mu.len() || currents.iter().any(|a| !a.is_finite()) {
            return Err(Error("每个区域都须有明确的积分电流，包括零电流。"));
        }
        let reused = self.prepared.as_ref().is_some_and(|p| p.grid == *grid);
        if !reused {
            // Only one operator may stay resident in the worker.
            self.prepared = None;
            stage(0);
            let mesh = grid.build()?;
            stage(1);
            let k = mesh.assemble(&grid.mu);
            stage(2);
            let factor = Factor::new(&k)?;
            self.prepared = Some(Prepared {
                grid: grid.clone(),
                mesh,
                k,
                factor,
            });
        }
        stage(if reused { 3 } else { 4 });
        let prepared = self.prepared.as_ref().unwrap();
        let mesh = &prepared.mesh;
        let mut rhs = vec![0.; mesh.n];
        let mut integrated = vec![0.; currents.len()];
        for (e, t) in mesh.tri.iter().enumerate() {
            let id = mesh.tags[e] as usize;
            let amp = currents[id] * mesh.area[e] / mesh.volumes[id];
            integrated[id] += amp;
            for &node in t {
                if let Some(v) = rhs.get_mut(mesh.dof[node as usize]) {
                    *v += amp / 3.;
                }
            }
        }
        let mut free = prepared.factor.solve(&rhs);
        let (r, mut residual) = factor::residual(&prepared.k, &free, &rhs);
        if residual > 1e-8 {
            for (x, y) in free.iter_mut().zip(prepared.factor.solve(&r)) {
                *x += y;
            }
            residual = factor::residual(&prepared.k, &free, &rhs).1;
        }
        if !residual.is_finite() || residual > 1e-8 {
            return Err(Error("静磁方程相对残差未通过 10⁻⁸，请检查尺寸和磁导率。"));
        }
        stage(5);
        let az: Vec<f64> = mesh
            .dof
            .iter()
            .map(|i| free.get(*i).copied().unwrap_or(0.))
            .collect();
        let mut b = Vec::with_capacity(mesh.tri.len());
        for (e, t) in mesh.tri.iter().enumerate() {
            let g = mesh.gradients(e);
            let a = t.map(|i| az[i as usize]);
            let derivative = |k: usize| {
                ((a[1] - a[0]) * g[1][k] + (a[2] - a[0]) * g[2][k]) / (2. * mesh.area[e])
            };
            let field = [derivative(1), -derivative(0)];
            if !field.iter().all(|v| v.is_finite()) {
                return Err(Error("磁密恢复出现非有限值。"));
            }
            b.push(field);
        }
        Ok(Solution {
            az,
            b,
            currents: integrated,
            reused,
            residual,
        })
    }
}

#[cfg(test)]
mod validation;
