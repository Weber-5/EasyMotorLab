use em_steady::solve_json;
use serde_json::{json, Value};
use std::f64::consts::{PI, TAU};

fn run(params: &Value) -> Value {
    serde_json::from_str(&solve_json(&params.to_string())).unwrap()
}
fn solved(params: &Value) -> Value {
    let out = run(params);
    assert_eq!(out["ok"], true, "{out}");
    assert!(read(&out, "balanceError").abs() <= 1e-6);
    assert!(read(&out, "kvlError") < 1e-8);
    out
}
fn rejected(p: &Value, key: &str) {
    let out = run(p);
    assert_eq!(out["ok"], false, "{out}");
    assert_eq!(out["field"], key, "{out}");
    assert!(out.get("values").is_none());
    assert!(!out["message"].as_str().unwrap().is_empty());
}
fn read(out: &Value, k: &str) -> f64 {
    out["values"][k]
        .as_f64()
        .unwrap_or_else(|| panic!("{k}: {out}"))
}
fn vector(out: &Value, k: &str) -> [f64; 2] {
    serde_json::from_value(out["vectors"][k].clone()).unwrap()
}
fn near(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-8, "{a} != {b}");
}
fn relative(out: &Value, key: &str, axis: &str) -> [f64; 2] {
    let [x, y] = vector(out, key);
    let [a, b] = vector(out, axis);
    [(x * a + y * b) / a.hypot(b), (y * a - x * b) / a.hypot(b)]
}
fn expect_vec(actual: [f64; 2], expected: [f64; 2]) {
    near(actual[0], expected[0]);
    near(actual[1], expected[1]);
}
fn dc() -> Value {
    json!({"family":"dc","voltage":220,"fieldVoltage":110,"excitation":"separate","given":"current",
    "current":10,"ra":1,"rf":110,"brush":0,"kFlux":1.3,"lossTorque":0.5})
}
fn sm() -> Value {
    json!({"family":"sm","voltage":380,"frequency":50,"baseFrequency":50,"connection":"Y",
    "sequence":"ABC","poles":4,"load":10,"field":0.8,"ra":1.4,"xd":32,"xq":18,"ke":180,"rf":60,"rotLoss":90})
}
fn im() -> Value {
    json!({"family":"im","voltage": 1.202_f64.hypot(0.128)*3f64.sqrt(),"frequency":50,"baseFrequency":50,
    "connection":"Y","sequence":"ABC","poles":4,"speed":1425,"given":"speed","r1":0.05,
    "x1":0.20,"r2":0.04,"x2":0.60,"rfe":25,"xm":5,"lossTorque":0})
}
fn tx() -> Value {
    json!({"family":"tx","voltage":1.29608_f64.hypot(0.03344),"frequency":50,"baseFrequency":50,
    "supply":"hv","secondary":"loaded","windings":[
        {"side":"hv","turns":440,"sign":1,"terminals":["H1","H2"]},
        {"side":"lv","turns":220,"sign":1,"terminals":["X1","X2"]}],
    "rHv":0.10,"xHv":0.10,
    "rLv":0.025,"xLv":0.025,"rfe":25,"xm":10,"magSide":"hv","loadR":0.2,"loadX":0.15})
}

#[test]
fn separate_shunt_and_back_substitution() {
    let mut p = dc();
    for excitation in ["separate", "shunt"] {
        p["excitation"] = json!(excitation);
        p["given"] = json!("current");
        let a = solved(&p);
        assert_eq!(a["vectors"], json!({}));
        near(
            read(&a, "field"),
            if excitation == "shunt" { 2. } else { 1. },
        );
        near(read(&a, "emf"), 210.);
        near(
            read(&a, "supplyCurrent"),
            if excitation == "shunt" { 12. } else { 10. },
        );
        near(read(&a, "armatureCopper"), 100.);
        near(read(&a, "convertedPower"), 2100.);
        near(
            read(&a, "shaftPower"),
            read(&a, "load") * read(&a, "speed") * TAU / 60.,
        );
        p["given"] = json!("load");
        p["load"] = json!(read(&a, "load"));
        near(read(&solved(&p), "speed"), read(&a, "speed"));
        p["given"] = json!("speed");
        p["speed"] = json!(read(&a, "speed"));
        near(read(&solved(&p), "current"), 10.);
    }
    p["given"] = json!("load");
    p["load"] = json!(0);
    p["brush"] = json!(2);
    near(read(&solved(&p), "shaftPower"), 0.);
    p["load"] = json!(5000);
    rejected(&p, "load");
    p["kFlux"] = json!(0);
    rejected(&p, "kFlux");
}

#[test]
fn v_curve_from_arbitrary_excitation_and_load() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../cases/sm4-result.json")).unwrap();
    let mut p = sm();
    for reference in fixture["points"].as_array().unwrap() {
        p["field"] = reference["field_a"].clone();
        let a = solved(&p);
        for (actual, expected) in [
            ("current", "current_a"),
            ("power", "stator_power_w"),
            ("reactive", "reactive_var"),
            ("id", "id_a"),
            ("iq", "iq_a"),
            ("pf", "pf"),
            ("fieldCopper", "field_copper_w"),
        ] {
            near(read(&a, actual), reference[expected].as_f64().unwrap());
        }
        near(
            read(&a, "delta").to_radians(),
            reference["delta_rad"].as_f64().unwrap(),
        );
        near(read(&a, "speed"), 1500.);
        assert!(read(&a, "kclError") < 1e-8);
        expect_vec(
            vector(&a, "I"),
            serde_json::from_value(reference["vectors"]["current"].clone()).unwrap(),
        );
    }
    p["field"] = json!(1.378);
    p["load"] = json!(6.3);
    let a = solved(&p);
    near(read(&a, "shaftPower"), 6.3 * 50. * PI);
    p["load"] = json!(999);
    rejected(&p, "load");
    p["mode"] = json!("generator");
    rejected(&p, "mode");
}

#[test]
fn round_rotor_limit_and_sequence() {
    let mut p = sm();
    p["xd"] = p["xq"].clone();
    p["ra"] = json!(0);
    p["poles"] = json!(2);
    for (conn, seq, sign) in [("Y", "ABC", 1.), ("D", "ACB", -1.)] {
        p["connection"] = json!(conn);
        p["sequence"] = json!(seq);
        let a = solved(&p);
        let u = read(&a, "phaseVoltage");
        near(
            u,
            if conn == "Y" {
                380. / 3f64.sqrt()
            } else {
                380.
            },
        );
        near(
            read(&a, "lineCurrent"),
            read(&a, "current") * if conn == "Y" { 1. } else { 3f64.sqrt() },
        );
        near(read(&a, "speed"), 3000.);
        near(
            read(&a, "power"),
            3. * u * 144. * read(&a, "delta").to_radians().sin() / 18.,
        );
        let b = vector(&a, "UB");
        near(b[1].atan2(b[0]).to_degrees(), -120. * sign);
        let v = relative(
            &a,
            if conn == "Y" { "UAB" } else { "IA" },
            if conn == "Y" { "UA" } else { "IAB" },
        );
        near(
            v[1].atan2(v[0]).to_degrees(),
            if conn == "Y" { 30. * sign } else { -30. * sign },
        );
    }
}

#[test]
fn induction_rotor_limit_and_known_phasors() {
    let mut p = im();
    let a = solved(&p);
    near(read(&a, "slip"), 0.05);
    near(read(&a, "rotorFrequency"), 2.5);
    near(read(&a, "rotorCopper"), read(&a, "gapPower") * 0.05);
    expect_vec(relative(&a, "I2", "Vg"), [0.8, -0.6]);
    expect_vec(relative(&a, "I", "Vg"), [0.84, -0.8]);
    expect_vec(relative(&a, "U", "Vg"), [1.202, 0.128]);
    p["given"] = json!("load");
    p["load"] = json!(read(&a, "load"));
    near(read(&solved(&p), "speed"), 1425.);
    p["load"] = json!(1e5);
    rejected(&p, "load");
    p["given"] = json!("locked");
    let locked = solved(&p);
    near(read(&locked, "convertedPower"), 0.);
    assert!(read(&locked, "torque") > 0.);
    p["given"] = json!("speed");
    p["speed"] = json!(1500);
    let sync = solved(&p);
    near(read(&sync, "gapPower"), 0.);
    assert!(read(&sync, "current") > 0.);
    p["poles"] = json!(6);
    rejected(&p, "speed");
}

#[test]
fn transformer_referral_and_supply() {
    let mut p = tx();
    let a = solved(&p);
    expect_vec(relative(&a, "Vm", "U2p"), [1.14, 0.02]);
    expect_vec(relative(&a, "I", "U2p"), [0.8476, -0.7132]);
    expect_vec(relative(&a, "U", "U2p"), [1.29608, 0.03344]);
    p["loadX"] = json!(-0.15);
    for (side, ratio) in [("hv", 2.), ("lv", 0.5)] {
        p["supply"] = json!(side);
        let b = solved(&p);
        near(read(&b, "ratio"), ratio);
        near(read(&b, "r2Ref"), if side == "hv" { 0.1 } else { 0.025 });
        near(read(&b, "x2Ref"), if side == "hv" { 0.1 } else { 0.025 });
        near(read(&b, "rfeRef"), if side == "hv" { 25. } else { 6.25 });
        near(read(&b, "xmRef"), if side == "hv" { 10. } else { 2.5 });
        for k in 0..2 {
            near(vector(&b, "U2p")[k], ratio * vector(&b, "U2")[k]);
            near(vector(&b, "I2p")[k] * ratio, vector(&b, "I2")[k]);
        }
        assert!(relative(&b, "I2", "U2")[1] > 0.);
        p["secondary"] = json!("open");
        let open = solved(&p);
        near(read(&open, "secondaryCurrent"), 0.);
        near(
            read(&open, "estimatedRfe"),
            if side == "hv" { 25. } else { 6.25 },
        );
        p["secondary"] = json!("loaded");
    }
    p["windings"][1]["turns"] = json!(0);
    rejected(&p, "windings");
    let mut p = tx();
    p["windings"][1]["sign"] = json!(-1);
    rejected(&p, "windings");
    p["windings"][1]["terminals"] = json!(["X2", "X1"]);
    assert_eq!(solved(&p), solved(&tx()));
    p["windings"][1]["terminals"] = json!(["X2"]);
    rejected(&p, "windings");
}

#[test]
fn reactive_sign_and_phase_angle_come_from_unrounded_complex_power() {
    // Compensate a 10 Ω magnetizing reactance with a pure capacitor on the
    // secondary. Referred to the high side the 2.5 Ω load becomes 10 Ω.
    let mut p = tx();
    for k in ["rHv", "xHv", "rLv", "xLv", "loadR"] {
        p[k] = json!(0);
    }
    p["voltage"] = json!(100);
    for (x, sign) in [(-3., 1.), (-2.5, 0.), (-2., -1.)] {
        p["loadX"] = json!(x);
        let a = solved(&p);
        let q = read(&a, "reactive");
        if sign == 0. {
            near(q, 0.);
            near(read(&a, "pf"), 1.);
            near(read(&a, "phi"), 0.);
        } else {
            assert!(q * sign > 0.);
            assert!(read(&a, "phi") * sign > 0.);
        }
    }
    p["magSide"] = Value::Null;
    rejected(&p, "magSide");
    p["magSide"] = json!("hv");
    p["magModel"] = json!("series");
    rejected(&p, "magModel");
}

#[test]
fn no_load_inverse_and_unavailable_values() {
    let mut p =
        json!({"family":"tx","secondary":"estimate","voltage":100,"current":0.5,"power":30});
    let a = run(&p);
    near(read(&a, "ironCurrent"), 0.3);
    near(read(&a, "magnetizingCurrent"), 0.4);
    near(read(&a, "estimatedRfe"), 100. / 0.3);
    near(read(&a, "estimatedXm"), 250.);
    p["power"] = json!(0);
    let b = run(&p);
    assert!(b["values"].get("estimatedRfe").is_none());
    assert!(!b["notes"].as_array().unwrap().is_empty());
    p["power"] = json!(51);
    rejected(&p, "power");
    p["voltage"] = json!(0);
    rejected(&p, "voltage");
}
