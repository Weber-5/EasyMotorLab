use super::*;

// Coefficients in ascending order. Each derivative root partitions [0,1]
// into monotone intervals. Isolate crossings instead of sampling an angle grid.
fn value(poly: &[f64], x: f64) -> f64 {
    poly.iter().rev().fold(0., |acc, c| acc * x + c)
}
fn derivative(poly: &[f64]) -> Vec<f64> {
    poly.iter()
        .enumerate()
        .skip(1)
        .map(|(n, c)| n as f64 * c)
        .collect()
}
fn roots(poly: &[f64]) -> Vec<f64> {
    if poly.len() == 2 {
        let root = -poly[0] / poly[1];
        return if (0.0..=1.0).contains(&root) {
            vec![root]
        } else {
            vec![]
        };
    }
    let mut ends = roots(&derivative(poly));
    ends.push(1.);
    let mut roots = Vec::new();
    let mut start = 0.;
    if poly[0] == 0. {
        roots.push(0.);
    }
    for end in ends {
        let left = value(poly, start);
        let right = value(poly, end);
        if right == 0. {
            roots.push(end);
        } else if left != 0. && left.is_sign_positive() != right.is_sign_positive() {
            let (mut lo, mut hi) = (start, end);
            for _ in 0..56 {
                let mid = (lo + hi) / 2.;
                if value(poly, mid).is_sign_positive() == left.is_sign_positive() {
                    lo = mid
                } else {
                    hi = mid
                }
            }
            roots.push((lo + hi) / 2.);
        }
        start = end;
    }
    roots
}

// t=tan(δ/2) converts the dq equations into a quartic. Terms b,c are
// iq and E+(Xd-Xq)id multiplied by (1+t²), respectively.
fn angle(u: f64, e: f64, r: f64, xd: f64, xq: f64, target: f64) -> Checked<f64> {
    let det = xd * xq + r * r;
    let f = (xd - xq) / det;
    let b = [r * (u - e) / det, 2. * xd * u / det, -r * (u + e) / det];
    let c = [e + f * xq * (u - e), -2. * f * r * u, e - f * xq * (u + e)];
    let mut poly = [-target, 0., -2. * target, 0., -target];
    for (n, v) in b.iter().enumerate() {
        for (m, w) in c.iter().enumerate() {
            poly[n + m] += 3. * v * w;
        }
    }
    // Under light load, stator resistance can make δ slightly negative while
    // both converted power and shaft power are positive. Search outwards from 0
    // in the direction that reduces the initial error on the rising branch.
    let sign = if poly[0] > 0. { -1. } else { 1. };
    poly[1] *= sign;
    poly[3] *= sign;
    let slope = derivative(&poly);
    let threshold = poly.iter().map(|x| x.abs()).sum::<f64>() * 64. * f64::EPSILON;
    let t = roots(&poly)
        .into_iter()
        .find(|t| sign * value(&slope, *t) > threshold)
        .ok_or_else(|| no_point("load"))?;
    Ok(sign * 2. * t.atan())
}

pub(super) fn solve(p: &Input, a: &mut Answer) -> Checked<()> {
    let grid = Grid::from(p)?;
    let r = p.nonnegative("ra")?;
    let round = p.0["kind"] == "round";
    let xd = p.positive(if round { "xs" } else { "xd" })? * grid.scale;
    let xq = if round {
        xd
    } else {
        p.positive("xq")? * grid.scale
    };
    if xd < xq {
        return Err(invalid("xq", "当前凸极模型要求 Xd ≥ Xq。"));
    }
    let field = p.positive("field")?;
    let uf = p.positive("rf")? * field;
    let e = p.positive("ke")? * field * grid.scale;
    let load = p.nonnegative("load")?;
    let shaft = load * grid.omega;
    let rot = p.nonnegative("rotLoss")?;
    let u = grid.u;
    let delta = angle(u, e, r, xd, xq, shaft + rot)?;
    let (s, c) = delta.sin_cos();
    let det = xd * xq + r * r;
    let id = (xq * (u * c - e) - r * u * s) / det;
    let iq = (r * (u * c - e) + xd * u * s) / det;
    let q = C(c, -s);
    let d = q.j() * -1.;
    let i = d * id + q * iq;
    let emf = q * e;
    let ri = i * r;
    let vd = d.j() * (xd * id);
    let vq = q.j() * (xq * iq);
    let pem = 3. * iq * (e + (xd - xq) * id);
    let power = grid.record(a, i);
    let copper = 3. * r * i.norm_sq();
    a.vectors.extend([
        ("E", emf),
        ("Id", d * id),
        ("Iq", q * iq),
        ("RaI", ri),
        ("XdId", vd),
        ("XqIq", vq),
    ]);
    if round {
        a.vectors.insert("XsI", vd + vq);
    }
    a.values.extend([
        ("id", id),
        ("iq", iq),
        ("emf", e),
        ("delta", delta.to_degrees()),
        ("field", field),
        ("fieldVoltage", uf),
        ("load", load),
        ("torque", pem / grid.omega),
        ("fieldCopper", uf * field),
        ("statorCopper", copper),
        ("convertedPower", pem),
        ("rotLoss", rot),
        ("shaftPower", shaft),
        ("speed", grid.rpm),
    ]);
    a.efficiency(power + uf * field, shaft);
    a.notes
        .push("仅已同步电动稳态。在 ±90° 内从零向外求正斜率解，不能据此判断实际失步。");
    if delta < 0. {
        a.notes
            .push("轻载时电阻压降可能使功角略为负值，功率方向由实际复功率决定。");
    }
    a.notes
        .push("内电势随励磁与频率线性变化。未单列铁损，总效率含独立励磁铜损。");
    let closure = (C(u, 0.) - emf - ri - vd - vq).abs();
    let kcl = (i - d * (i * d.conj()).0 - q * (i * q.conj()).0).abs();
    let balance = power - copper - shaft - rot;
    if (pem - shaft - rot).abs() > 1e-6 {
        return Err(no_point("load"));
    }
    a.check(closure, kcl, balance)
}
