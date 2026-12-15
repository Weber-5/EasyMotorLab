use crate::{Error, Result};

pub type Upper = Vec<Vec<(usize, f64)>>;

/// Left-looking LDLᵀ with a symbolic elimination tree. Only the strict lower
/// part of the unit triangular factor is stored. No pivoting: the assembled
/// Dirichlet problem has to be symmetric positive definite.
pub struct Factor {
    offsets: Vec<usize>,
    rows: Vec<usize>,
    values: Vec<f64>,
    diagonal: Vec<f64>,
}

impl Factor {
    pub fn new(k: &Upper) -> Result<Self> {
        let n = k.len();
        let mut parent = vec![n; n];
        let mut mark = vec![n; n];
        let mut counts = vec![0; n];
        for (col, entries) in k.iter().enumerate() {
            mark[col] = col;
            for &(mut i, _) in entries {
                while mark[i] != col {
                    mark[i] = col;
                    counts[i] += 1;
                    if parent[i] == n {
                        parent[i] = col;
                    }
                    i = parent[i];
                }
            }
        }
        let mut offsets = vec![0; n + 1];
        for i in 0..n {
            offsets[i + 1] = offsets[i] + counts[i];
            if offsets[i + 1] > 12_000_000 {
                return Err(Error("分解超出容量，请降低网格级别。"));
            }
        }
        let mut rows = vec![0; offsets[n]];
        let mut values = vec![0.; offsets[n]];
        let mut diagonal = vec![0.; n];
        let mut end = offsets.clone();
        let mut rhs = vec![0.; n];
        let mut path = Vec::new();
        let mut stack = Vec::new();
        mark.fill(n);
        for (col, entries) in k.iter().enumerate() {
            mark[col] = col;
            for &(mut i, a) in entries {
                rhs[i] += a;
                while mark[i] != col {
                    path.push(i);
                    mark[i] = col;
                    i = parent[i];
                }
                stack.extend(path.drain(..).rev());
            }
            let mut pivot = std::mem::take(&mut rhs[col]);
            while let Some(i) = stack.pop() {
                let y = std::mem::take(&mut rhs[i]);
                for j in offsets[i]..end[i] {
                    rhs[rows[j]] -= values[j] * y;
                }
                let v = y / diagonal[i];
                pivot -= v * y;
                let j = end[i];
                rows[j] = col;
                values[j] = v;
                end[i] += 1;
            }
            if !(pivot.is_finite() && pivot > 0.) {
                return Err(Error("刚度矩阵非正定，请检查边界、材料和狭长单元。"));
            }
            diagonal[col] = pivot;
        }
        Ok(Self {
            offsets,
            rows,
            values,
            diagonal,
        })
    }

    pub fn solve(&self, b: &[f64]) -> Vec<f64> {
        let mut x = b.to_vec();
        for i in 0..b.len() {
            let u = x[i];
            for j in self.offsets[i]..self.offsets[i + 1] {
                x[self.rows[j]] -= self.values[j] * u;
            }
        }
        for i in (0..b.len()).rev() {
            let mut u = x[i] / self.diagonal[i];
            for j in self.offsets[i]..self.offsets[i + 1] {
                u -= self.values[j] * x[self.rows[j]];
            }
            x[i] = u;
        }
        x
    }
}

pub fn residual(k: &Upper, x: &[f64], b: &[f64]) -> (Vec<f64>, f64) {
    let mut r = b.to_vec();
    for (j, entries) in k.iter().enumerate() {
        for &(i, a) in entries {
            r[i] -= a * x[j];
            if i != j {
                r[j] -= a * x[i];
            }
        }
    }
    let norm = |v: &[f64]| v.iter().map(|z| z * z).sum::<f64>().sqrt();
    let ratio = norm(&r) / norm(b).max(1e-30);
    (r, ratio)
}
