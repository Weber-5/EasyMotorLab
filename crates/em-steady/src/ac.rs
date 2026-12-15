use super::*;
use std::ops::{Add, Div, Mul, Sub};

#[derive(Clone, Copy, Serialize)]
pub(super) struct C(pub f64, pub f64);
impl C {
    pub fn abs(self) -> f64 {
        self.0.hypot(self.1)
    }
    pub fn norm_sq(self) -> f64 {
        self.0 * self.0 + self.1 * self.1
    }
    pub fn conj(self) -> Self {
        Self(self.0, -self.1)
    }
    pub fn j(self) -> Self {
        Self(-self.1, self.0)
    }
}
impl Add for C {
    type Output = Self;
    fn add(self, b: Self) -> Self {
        Self(self.0 + b.0, self.1 + b.1)
    }
}
impl Sub for C {
    type Output = Self;
    fn sub(self, b: Self) -> Self {
        Self(self.0 - b.0, self.1 - b.1)
    }
}
impl Mul for C {
    type Output = Self;
    fn mul(self, b: Self) -> Self {
        Self(self.0 * b.0 - self.1 * b.1, self.0 * b.1 + self.1 * b.0)
    }
}
impl Mul<f64> for C {
    type Output = Self;
    fn mul(self, k: f64) -> Self {
        Self(self.0 * k, self.1 * k)
    }
}
impl Div for C {
    type Output = Self;
    fn div(self, b: Self) -> Self {
        let n = b.norm_sq();
        Self(
            (self.0 * b.0 + self.1 * b.1) / n,
            (self.1 * b.0 - self.0 * b.1) / n,
        )
    }
}

pub(super) struct Grid {
    pub u: f64, // phase voltage, winding A reference
    pub hz: f64,
    pub scale: f64,
    pub omega: f64, // mechanical synchronous angular speed, positive along sequence
    pub rpm: f64,
    y: bool,
    abc: bool,
    line: f64,
}
impl Grid {
    pub fn from(p: &Input) -> Checked<Self> {
        let hz = p.positive("frequency")?;
        let poles = p.positive("poles")?;
        if poles % 2. != 0. {
            return Err(invalid("poles", "极数须为正偶数。"));
        }
        let y = p.option("connection", &["Y", "D"])? == "Y";
        let line = p.positive("voltage")?;
        Ok(Self {
            u: if y { line / 3f64.sqrt() } else { line },
            hz,
            scale: hz / p.positive("baseFrequency")?,
            omega: TAU * hz * 2. / poles,
            rpm: 120. * hz / poles,
            abc: p.option("sequence", &["ABC", "ACB"])? == "ABC",
            y,
            line,
        })
    }
    pub fn record(&self, a: &mut Answer, i: C) -> f64 {
        let u = C(self.u, 0.);
        let b = C(-0.5, if self.abc { -0.5 } else { 0.5 } * 3f64.sqrt());
        let c = b.conj();
        // A/B/C are winding references. Under Δ they correspond to AB/BC/CA.
        let (uab, ia) = if self.y {
            (u - u * b, i)
        } else {
            a.vectors
                .extend([("IAB", i), ("IBC", i * b), ("ICA", i * c)]);
            (u, i - i * c)
        };
        a.vectors.extend([
            ("UA", u),
            ("UB", u * b),
            ("UC", u * c),
            ("IA", ia),
            ("IB", ia * b),
            ("IC", ia * c),
            ("UAB", uab),
            ("UBC", uab * b),
            ("UCA", uab * c),
        ]);
        a.values.extend([
            ("voltage", self.line),
            ("lineCurrent", ia.abs()),
            ("frequency", self.hz),
            ("syncSpeed", self.rpm),
        ]);
        a.notes.push(if self.abc {
            "ABC 正序，A 绕组电压为相角零点。"
        } else {
            "ACB 逆序，磁场转向反转，转速和负载按同向轴的大小给出。"
        });
        a.notes
            .push("平衡正弦稳态，每相有效值，电流流入为正。感抗按频率线性换算。");
        a.ac_input(u, i, 3.)
    }
}

impl Answer {
    pub(super) fn ac_input(&mut self, u: C, i: C, phases: f64) -> f64 {
        let s = u * i.conj() * phases;
        self.vectors.extend([("U", u), ("I", i)]);
        self.values.extend([
            ("current", i.abs()),
            ("phaseVoltage", u.abs()),
            ("power", s.0),
            ("reactive", s.1),
            ("apparent", s.abs()),
        ]);
        if s.abs() > 0. {
            self.values
                .extend([("pf", s.0 / s.abs()), ("phi", s.1.atan2(s.0).to_degrees())]);
        } else {
            self.notes.push("视在功率为零，功率因数与相位差未定义。");
        }
        s.0
    }
}
