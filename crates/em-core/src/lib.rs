//! Balanced, wye-connected wound-field synchronous motor. Steady state only.
//! Phase RMS phasors use exp(+jωt), V_A is real and terminal current is inward.
//! q points along E, d lags q by 90 electrical degrees; δ = arg(V) - arg(E).
use serde::{Deserialize, Serialize};
use std::f64::consts::{FRAC_PI_2, TAU};

#[derive(Deserialize, Debug)]
pub struct Machine {
    pub schema_version: u32,
    pub machine_id: String,
    pub revision: String,
    pub topology: String,
    pub provenance: String,
    pub circuit: Circuit,
    pub winding: Winding,
}
#[derive(Deserialize, Debug)]
pub struct Winding {
    pub poles: u32,
    pub phases: u32,
    pub connection: String,
}
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Circuit {
    pub r_s_ohm: f64,
    pub x_d_ohm: f64,
    pub x_q_ohm: f64,
    pub back_emf_v_per_a: f64,
    pub r_field_ohm: f64,
    pub rotational_loss_w: f64,
    pub base_frequency_hz: f64,
}
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Case {
    pub schema_version: u32,
    pub case_id: String,
    pub machine_id: String,
    pub model_revision: String,
    pub mode: String,
    pub solver_id: String,
    pub reference_axis: String,
    pub line_voltage_v: f64,
    pub frequency_hz: f64,
    pub load_torque_nm: f64,
    pub field_currents_a: Vec<f64>,
    pub initial_field_a: f64,
}
#[derive(Serialize, Debug)]
pub struct Series {
    pub case_id: String,
    pub solver_id: String,
    pub model_revision: String,
    pub machine_id: String,
    pub provenance: String,
    pub points: Vec<Point>,
}
#[derive(Serialize, Debug)]
pub struct Point {
    pub field_a: f64,
    pub speed_rpm: f64,
    pub delta_rad: f64,
    pub id_a: f64,
    pub iq_a: f64,
    pub current_a: f64,
    pub pf: f64,
    pub stator_power_w: f64,
    pub reactive_var: f64,
    pub stator_copper_w: f64,
    pub field_copper_w: f64,
    pub shaft_power_w: f64,
    pub rotational_loss_w: f64,
    pub balance_error_w: f64,
    pub kvl_error_v: f64,
    pub vectors: Vectors,
}
/// Cartesian coordinates [real, imaginary]. No graphics coordinates or scale.
#[derive(Serialize, Debug)]
pub struct Vectors {
    pub v: [f64; 2],
    pub emf: [f64; 2],
    pub current: [f64; 2],
    pub i_d: [f64; 2],
    pub i_q: [f64; 2],
    pub ri: [f64; 2],
    pub jxd_id: [f64; 2],
    pub jxq_iq: [f64; 2],
}
pub const SOLVER: &str = "sm-dq-rms.v1";

pub fn solve(m: &Machine, case: &Case) -> Result<Series, &'static str> {
    let c = &m.circuit;
    if m.schema_version != 1
        || case.schema_version != 1
        || case.machine_id != m.machine_id
        || m.revision != case.model_revision
        || m.topology != "wound_salient"
        || case.mode != "motor"
        || case.solver_id != SOLVER
        || m.provenance != "synthetic"
        || case.reference_axis != "phase_A_voltage"
        || m.winding.connection != "Y"
        || m.winding.phases != 3
        || m.machine_id.is_empty()
        || case.case_id.is_empty()
    {
        return Err("CASE_MISMATCH");
    }
    if m.winding.poles < 2
        || m.winding.poles % 2 != 0
        || ![
            case.line_voltage_v,
            case.frequency_hz,
            c.x_d_ohm,
            c.x_q_ohm,
            c.back_emf_v_per_a,
            c.r_field_ohm,
            c.base_frequency_hz,
        ]
        .iter()
        .all(|x| x.is_finite() && *x > 0.)
        || ![case.load_torque_nm, c.r_s_ohm, c.rotational_loss_w]
            .iter()
            .all(|x| x.is_finite() && *x >= 0.)
        || case.frequency_hz != c.base_frequency_hz
        || c.x_d_ohm < c.x_q_ohm
    {
        return Err("OUT_OF_DOMAIN");
    }
    if case.field_currents_a.is_empty()
        || case.field_currents_a.len() > 501
        || !case.field_currents_a.contains(&case.initial_field_a)
        || case
            .field_currents_a
            .iter()
            .any(|x| !x.is_finite() || *x <= 0.)
        || case.field_currents_a.windows(2).any(|ab| ab[1] <= ab[0])
    {
        return Err("INVALID_SWEEP");
    }
    let v = case.line_voltage_v / 3_f64.sqrt();
    let speed = 120. * case.frequency_hz / f64::from(m.winding.poles);
    let shaft = case.load_torque_nm * TAU * speed / 60.;
    let target = shaft + c.rotational_loss_w;
    if !target.is_finite() || target <= 0.0 {
        return Err("OUT_OF_DOMAIN");
    }
    let mut points = Vec::with_capacity(case.field_currents_a.len());
    for &field in &case.field_currents_a {
        points.push(solve_point(c, field, v, speed, shaft, target)?)
    }
    Ok(Series {
        case_id: case.case_id.clone(),
        solver_id: case.solver_id.clone(),
        machine_id: m.machine_id.clone(),
        model_revision: m.revision.clone(),
        provenance: m.provenance.clone(),
        points,
    })
}

fn solve_point(
    c: &Circuit,
    field: f64,
    v: f64,
    speed: f64,
    shaft: f64,
    target: f64,
) -> Result<Point, &'static str> {
    let (r, xd, xq) = (c.r_s_ohm, c.x_d_ohm, c.x_q_ohm);
    let e = c.back_emf_v_per_a * field;
    let det = xd * xq + r * r;
    // U cosδ - E = Xd id + R iq, U sinδ = -R id + Xq iq.
    let at = |a: f64| {
        let (s, b) = a.sin_cos();
        let id = (xq * (v * b - e) - r * v * s) / det;
        let iq = (r * (v * b - e) + xd * v * s) / det;
        (id, iq, 3. * iq * (e + (xd - xq) * id))
    };
    // Use only the first positive-slope intersection in the teaching interval.
    // The finite search interval is a declared restriction, not a stability proof.
    let mut lo = 0.;
    let mut hi = 0.;
    if at(lo).2 > target {
        return Err("NO_STABLE_POINT");
    }
    for i in 1..=2048 {
        hi = FRAC_PI_2 * f64::from(i) / 2048.;
        if at(hi).2 >= target {
            break;
        }
        lo = hi;
    }
    if hi <= lo {
        return Err("NO_STABLE_POINT");
    }
    for _ in 0..55 {
        let mid = (lo + hi) / 2.;
        if at(mid).2 < target {
            lo = mid
        } else {
            hi = mid
        }
    }
    let a = (lo + hi) / 2.;
    let (id, iq, pem) = at(a);
    if at(a + 1e-6).2 <= at(a - 1e-6).2 {
        return Err("NO_STABLE_POINT");
    }
    let (s, b) = a.sin_cos();
    let i_d = [-s * id, -b * id];
    let i_q = [b * iq, -s * iq];
    let current = [i_d[0] + i_q[0], i_d[1] + i_q[1]];
    let [ix, iy] = current;
    let amps = ix.hypot(iy);
    let p = 3. * v * ix;
    let q = -3. * v * iy;
    let copper = 3. * r * amps * amps;
    let field_copper = field * field * c.r_field_ohm;
    let residual = p - copper - target;
    let emf = [b * e, -s * e];
    let ri = [r * ix, r * iy];
    let jxd_id = [-xd * i_d[1], xd * i_d[0]];
    let jxq_iq = [-xq * i_q[1], xq * i_q[0]];
    let kvl =
        (emf[0] + ri[0] + jxd_id[0] + jxq_iq[0] - v).hypot(emf[1] + ri[1] + jxd_id[1] + jxq_iq[1]);
    let pf = p / p.hypot(q);
    if ![p, q, pem, field_copper, amps, residual, kvl, pf]
        .iter()
        .all(|x| x.is_finite())
        || kvl > 1e-8
        || residual.abs() > 1e-6
        || (pem - target).abs() > 1e-6
    {
        return Err("RESIDUAL_FAILED");
    }
    Ok(Point {
        field_a: field,
        speed_rpm: speed,
        delta_rad: a,
        id_a: id,
        iq_a: iq,
        current_a: amps,
        pf,
        stator_power_w: p,
        reactive_var: q,
        stator_copper_w: copper,
        field_copper_w: field_copper,
        shaft_power_w: shaft,
        rotational_loss_w: c.rotational_loss_w,
        balance_error_w: residual,
        kvl_error_v: kvl,
        vectors: Vectors {
            v: [v, 0.],
            emf,
            current,
            i_d,
            i_q,
            ri,
            jxd_id,
            jxq_iq,
        },
    })
}
