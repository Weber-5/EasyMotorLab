use super::*;

pub(super) fn dc(p: &Input, a: &mut Answer) -> Checked<()> {
    let u = p.positive("voltage")?;
    let shunt = p.option("excitation", &["separate", "shunt"])? == "shunt";
    let uf = if shunt {
        a.notes.push("并励，端电源同时供给电枢与励磁支路。");
        u
    } else {
        a.notes.push("他励，电枢与励磁由独立电源供电。");
        p.positive("fieldVoltage")?
    };
    let field = uf / p.positive("rf")?;
    let k = field * p.positive("kFlux")?;
    let r = p.positive("ra")?;
    let loss = p.nonnegative("lossTorque")?;
    let brush = p.nonnegative("brush")?;
    if brush >= u {
        return Err(invalid("brush", "刷对压降须小于电枢端电压。"));
    }
    let given = p.option("given", &["load", "speed", "current"])?;
    let i = match given {
        "load" => (p.nonnegative("load")? + loss) / k,
        "speed" => (u - brush - k * p.nonnegative("speed")? * TAU / 60.) / r,
        _ => p.nonnegative("current")?,
    };
    let e = u - brush - r * i;
    let omega = e / k;
    let torque = k * i;
    let load = if given == "load" {
        p.nonnegative("load")?
    } else {
        torque - loss
    };
    if omega < 0. || i < 0. || load < -1e-10 {
        return Err(no_point(match given {
            "speed" => "speed",
            "current" => "current",
            _ => "load",
        }));
    }
    let power = u * i;
    let supply = if shunt { i + field } else { i };
    let copper = i * i * r;
    let shaft = omega * load;
    let rotation = omega * loss;
    a.values.extend([
        ("voltage", u),
        ("fieldVoltage", uf),
        ("field", field),
        ("current", i),
        ("supplyCurrent", supply),
        ("speed", omega * 60. / TAU),
        ("emf", e),
        ("resistiveDrop", r * i),
        ("brushDrop", brush),
        ("torque", torque),
        ("load", load),
        ("power", power),
        ("fieldCopper", uf * field),
        ("armatureCopper", copper),
        ("brushLoss", brush * i),
        ("convertedPower", e * i),
        ("rotLoss", rotation),
        ("shaftPower", shaft),
    ]);
    a.efficiency(power + uf * field, shaft);
    a.notes
        .push("线性励磁，刷对总压降与损耗转矩恒定。效率计入励磁电源，电枢功率单列。");
    a.check(
        u - k * omega - r * i - brush,
        supply - i - if shunt { field } else { 0. },
        power - copper - brush * i - rotation - shaft,
    )
}

// With A=R₂(1+Z₁Ym), B=Z₁+jX₂(1+Z₁Ym), torque is K s / |A+B s|².
// The lower root is the rising-torque branch. The rationalized expression avoids
// subtracting nearly equal terms for very small torques, including T=0.
fn slip_for_torque(t: f64, k: f64, a: C, b: C) -> Checked<f64> {
    let m = k - 2. * t * (a * b.conj()).0;
    let n = t * a.norm_sq();
    let disc = m * m - 4. * t * b.norm_sq() * n;
    if m <= 0. || disc <= 0. {
        return Err(no_point("load"));
    }
    let s = 2. * n / (m + disc.sqrt());
    if !(0.0..=1.).contains(&s) {
        return Err(no_point("load"));
    }
    Ok(s)
}

pub(super) fn induction(p: &Input, a: &mut Answer) -> Checked<()> {
    let grid = Grid::from(p)?;
    let u = C(grid.u, 0.);
    let z1 = C(p.nonnegative("r1")?, p.nonnegative("x1")? * grid.scale);
    let y = C(
        1. / p.positive("rfe")?,
        -1. / (p.positive("xm")? * grid.scale),
    );
    let r = p.positive("r2")?;
    let x = p.nonnegative("x2")? * grid.scale;
    let loss = p.nonnegative("lossTorque")?;
    let alpha = C(1., 0.) + z1 * y;
    let beta = z1 + alpha.j() * x;
    let k = 3. * r * u.norm_sq() / grid.omega;
    let given = p.option("given", &["load", "speed", "locked", "idle"])?;
    let s = match given {
        "speed" => {
            let n = p.nonnegative("speed")?;
            let ns = grid.rpm;
            if n > ns {
                return Err(invalid("speed", "转速高于同步速，超出当前电动模型。"));
            }
            (ns - n) / ns
        }
        "locked" => 1.,
        _ => {
            let load = if given == "idle" {
                0.
            } else {
                p.nonnegative("load")?
            };
            a.notes
                .push("按恒损耗转矩反算，选择从同步速起转矩随转差率上升的低转差支路。");
            slip_for_torque(load + loss, k, alpha * r, beta)?
        }
    };
    let denominator = alpha * r + beta * s;
    let vg = u * C(r, s * x) / denominator;
    let i2 = u * s / denominator;
    let i0 = vg * y;
    let i = i2 + i0;
    let power = grid.record(a, i);
    let pg = 3. * r * u.norm_sq() * s / denominator.norm_sq();
    let torque = pg / grid.omega;
    let omega = grid.omega * (1. - s);
    let load = match given {
        "load" => p.nonnegative("load")?,
        "idle" => 0.,
        _ => torque - loss,
    };
    let shaft = load * omega;
    let stator = 3. * z1.0 * i.norm_sq();
    let iron = 3. * y.0 * vg.norm_sq();
    let rotor = 3. * r * i2.norm_sq();
    let rotation = loss * omega;
    let v2r = u * r / denominator;
    a.values.extend([
        ("slip", s),
        ("speed", omega * 60. / TAU),
        ("rotorFrequency", s * grid.hz),
        ("gapPower", pg),
        ("torque", torque),
        ("load", load),
        ("statorCopper", stator),
        ("ironLoss", iron),
        ("rotorCopper", rotor),
        ("convertedPower", (1. - s) * pg),
        ("rotLoss", rotation),
        ("shaftPower", shaft),
    ]);
    a.vectors.extend([
        ("Vg", vg),
        ("I0", i0),
        ("I2", i2),
        ("R2I2", v2r),
        ("X2I2", i2.j() * x),
        ("R1I", i * z1.0),
        ("X1I", i.j() * z1.1),
    ]);
    if s > 0. {
        a.values
            .extend([("rotorResistance", r / s), ("rcvt", r * (1. - s) / s)]);
    } else {
        a.notes
            .push("同步速，转子支路取开路极限，等效转换电阻无有限值。");
    }
    a.notes
        .push("转子量折算至定子侧。转换电阻表示机械功率，没有可接端子。损耗转矩按常量计。");
    a.efficiency(power, shaft);
    let kvl = (u - vg - z1 * i).abs().max((vg - v2r - i2.j() * x).abs());
    a.check(
        kvl,
        (i - i2 - i0).abs(),
        power - stator - iron - rotor - rotation - shaft,
    )
}
