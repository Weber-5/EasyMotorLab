use super::*;

// Reconstruct a parallel excitation branch. The full T circuit passes Vm and
// Pcore. Direct teaching measurements pass terminal readings (series ignored).
fn estimate(a: &mut Answer, u: f64, i: f64, p: f64) -> Checked<()> {
    let apparent = u * i;
    if p > apparent * (1. + 32. * f64::EPSILON) {
        return Err(invalid(
            "power",
            "输入有功超过视在功率，请核对电压、电流及总功率口径。",
        ));
    }
    let iron = p / u;
    let mag = ((i - iron).max(0.) * (i + iron)).sqrt();
    a.values
        .extend([("ironCurrent", iron), ("magnetizingCurrent", mag)]);
    let cutoff = i.max(1.) * 1e-12;
    if iron > cutoff {
        a.values.insert("estimatedRfe", u / iron);
    } else {
        a.notes
            .push("铁损电流接近零，铁损支路近似开路，不给出有限电阻。");
    }
    if mag > cutoff {
        a.values.insert("estimatedXm", u / mag);
    } else {
        a.notes
            .push("励磁分量接近零，励磁支路近似开路，不给出有限电抗。");
    }
    Ok(())
}

fn turns(p: &Input, side: Key, terminals: [&str; 2]) -> Checked<f64> {
    let windings = p.0["windings"]
        .as_array()
        .ok_or_else(|| invalid("windings", "缺少变压器绕组。"))?;
    let mut matches = windings.iter().filter(|w| w["side"] == side);
    let w = matches
        .next()
        .ok_or_else(|| invalid("windings", "缺少指定侧的绕组。"))?;
    let same = w["sign"] == 1 && w["terminals"] == serde_json::json!(terminals);
    let reversed =
        w["sign"] == -1 && w["terminals"] == serde_json::json!([terminals[1], terminals[0]]);
    if matches.next().is_some() || !(same || reversed) {
        return Err(invalid(
            "windings",
            "请核对高、低压绕组及同名端，H1 与 X1 须同极性。",
        ));
    }
    w["turns"]
        .as_u64()
        .filter(|&n| n > 0)
        .map(|n| n as f64)
        .ok_or_else(|| invalid("windings", "绕组匝数须为正整数。"))
}

pub(super) fn solve(p: &Input, a: &mut Answer) -> Checked<()> {
    let u = C(p.positive("voltage")?, 0.);
    let mode = p.option("secondary", &["open", "loaded", "estimate"])?;
    if mode == "estimate" {
        a.notes
            .push("单相输入读数反算，近似忽略一次铜损及一次串联压降。");
        return estimate(a, u.0, p.nonnegative("current")?, p.nonnegative("power")?);
    }
    let hv = p.option("supply", &["hv", "lv"])? == "hv";
    let mag_hv = p.option("magSide", &["hv", "lv"])? == "hv";
    if p.0.get("magModel").is_some() {
        p.option("magModel", &["parallel"])?;
    }
    let nh = turns(p, "hv", ["H1", "H2"])?;
    let nl = turns(p, "lv", ["X1", "X2"])?;
    let hz = p.positive("frequency")?;
    let scale = hz / p.positive("baseFrequency")?;
    let zh = C(p.nonnegative("rHv")?, p.nonnegative("xHv")? * scale);
    let zl = C(p.nonnegative("rLv")?, p.nonnegative("xLv")? * scale);
    let (z1, z2, ratio) = if hv {
        (zh, zl, nh / nl)
    } else {
        (zl, zh, nl / nh)
    };
    let r2 = ratio * ratio;
    let z2p = z2 * r2;
    let y0 = C(1. / p.positive("rfe")?, -1. / (p.positive("xm")? * scale))
        * if mag_hv == hv { 1. } else { 1. / r2 };
    let y2 = if mode == "open" {
        C(0., 0.)
    } else {
        let load = C(p.nonnegative("loadR")?, p.number("loadX")?);
        if load.abs() == 0. {
            return Err(invalid("loadR", "当前有载模型不包含短路试验。"));
        }
        let z = z2p + load * r2;
        if z.abs() == 0. {
            return Err(invalid("loadX", "二次支路总阻抗为零。"));
        }
        C(1., 0.) / z
    };
    let vm = u / (C(1., 0.) + z1 * (y0 + y2));
    let i2p = vm * y2;
    let u2p = vm - z2p * i2p;
    let u2 = u2p * (1. / ratio);
    let i2 = i2p * ratio;
    let i0 = vm * y0;
    let i = i0 + i2p;
    let power = a.ac_input(u, i, 1.);
    let p1 = z1.0 * i.norm_sq();
    let p2 = z2.0 * i2.norm_sq();
    let fe = y0.0 * vm.norm_sq();
    let output = u2 * i2.conj();
    let referred = u2p * i2p.conj();
    a.values.extend([
        ("voltage", u.0),
        ("frequency", hz),
        ("ratio", ratio),
        ("r1Ref", z1.0),
        ("x1Ref", z1.1),
        ("r2Ref", z2p.0),
        ("x2Ref", z2p.1),
        ("rfeRef", 1. / y0.0),
        ("xmRef", -1. / y0.1),
        ("primaryCopper", p1),
        ("secondaryCopper", p2),
        ("secondaryVoltage", u2.abs()),
        ("secondaryCurrent", i2.abs()),
        ("ironLoss", fe),
        ("outputPower", output.0),
        ("outputReactive", output.1),
        ("branchVoltage", vm.abs()),
        ("referralError", (output - referred).abs()),
    ]);
    a.vectors.extend([
        ("Vm", vm),
        ("U2p", u2p),
        ("I2p", i2p),
        ("U2", u2),
        ("I2", i2),
        ("I0", i0),
        ("R1I", i * z1.0),
        ("X1I", i.j() * z1.1),
        ("R2I2", i2p * z2p.0),
        ("X2I2", i2p.j() * z2p.1),
    ]);
    a.notes
        .push("单相正弦稳态。带撇号的量折算至供电侧，二次电流向负载为正，感抗随频率线性换算。");
    if mode == "open" {
        estimate(a, vm.abs(), i.abs(), power - p1)?;
        a.notes
            .push("按励磁支路电压与扣除一次铜损后的铁损，反算供电侧并联参数。");
    }
    a.check(
        (u - u2p - z2p * i2p - z1 * i).abs(),
        (i - i2p - i0).abs(),
        power - p1 - p2 - fe - output.0,
    )
}
