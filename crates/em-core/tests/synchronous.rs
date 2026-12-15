use em_core::{solve, Case, Machine};
fn fixture() -> (Machine, Case) {
    (
        serde_json::from_str(include_str!("../../../assets/machines/sm4/machine.json")).unwrap(),
        serde_json::from_str(include_str!("../../../cases/sm4-vcurve.json")).unwrap(),
    )
}
#[test]
fn checks_units_and_conventions() {
    let (m, c) = fixture();
    let points = solve(&m, &c).unwrap().points;
    assert_eq!(points.len(), 13);
    assert!(points[0].reactive_var > 0. && points.last().unwrap().reactive_var < 0.);
    for p in points {
        assert_eq!(p.speed_rpm, 1500.);
        assert!((p.vectors.v[0] * 3f64.sqrt() - 380.).abs() < 1e-9);
        assert!((p.shaft_power_w - 500. * std::f64::consts::PI).abs() < 1e-8);
        assert!(p.pf > 0. && p.pf <= 1.);
        assert!(p.kvl_error_v < 1e-8 && p.balance_error_w.abs() < 1e-6);
        assert!(p.delta_rad > 0. && p.vectors.emf[1] < 0.);
        let v = p.vectors;
        assert!((v.i_d[0] * v.i_q[0] + v.i_d[1] * v.i_q[1]).abs() < 1e-10);
    }
}
#[test]
fn round_rotor_limit_matches_sine_law() {
    let (mut m, c) = fixture();
    m.circuit.r_s_ohm = 0.;
    m.circuit.x_d_ohm = m.circuit.x_q_ohm;
    for p in solve(&m, &c).unwrap().points {
        let pred = 3. * p.vectors.v[0] * p.field_a * m.circuit.back_emf_v_per_a * p.delta_rad.sin()
            / m.circuit.x_d_ohm;
        assert!((p.stator_power_w - pred).abs() < 1e-7);
    }
}
#[test]
fn refuses_silent_fallbacks() {
    let (mut m, mut c) = fixture();
    c.mode = "generator".to_string();
    assert_eq!(solve(&m, &c).unwrap_err(), "CASE_MISMATCH");
    c.mode = "motor".into();
    c.frequency_hz = 60.;
    assert_eq!(solve(&m, &c).unwrap_err(), "OUT_OF_DOMAIN");
    c.frequency_hz = 50.;
    c.field_currents_a[0] = 0.;
    assert_eq!(solve(&m, &c).unwrap_err(), "INVALID_SWEEP");
    c.field_currents_a[0] = 0.7;
    c.load_torque_nm = 400.;
    assert_eq!(solve(&m, &c).unwrap_err(), "NO_STABLE_POINT");
    m.winding.poles = 3;
    assert_eq!(solve(&m, &c).unwrap_err(), "OUT_OF_DOMAIN");
}
#[test]
fn no_nan_or_misordered_current() {
    let (m, mut c) = fixture();
    c.line_voltage_v = f64::NAN;
    assert_eq!(solve(&m, &c).unwrap_err(), "OUT_OF_DOMAIN");
    c.line_voltage_v = 380.;
    c.field_currents_a.reverse();
    assert_eq!(solve(&m, &c).unwrap_err(), "INVALID_SWEEP");
}
