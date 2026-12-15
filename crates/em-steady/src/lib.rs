//! Steady-state, per-phase RMS, exp(+jωt). No I/O or mutable global state.
//! The caller owns revision, topology validation and run identity.
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::f64::consts::TAU;

mod ac;
mod motors;
mod synchronous;
mod transformer;
use ac::{Grid, C};

type Key = &'static str;
type Checked<T> = Result<T, Diagnostic>;

#[derive(Serialize, Debug)]
struct Diagnostic {
    ok: bool,
    field: Key,
    code: Key,
    message: Key,
}
fn invalid(field: Key, message: Key) -> Diagnostic {
    Diagnostic {
        ok: false,
        field,
        code: "INVALID_INPUT",
        message,
    }
}
fn no_point(field: Key) -> Diagnostic {
    Diagnostic {
        ok: false,
        field,
        code: "NO_STEADY_POINT",
        message: "当前模型在允许的电动支路内没有合格解。请核对负载、励磁和电压。",
    }
}

struct Input(Value);
impl Input {
    fn number(&self, k: Key) -> Checked<f64> {
        self.0[k]
            .as_f64()
            .filter(|v| v.is_finite())
            .ok_or_else(|| invalid(k, "缺少有效数值，请按标注单位填写。"))
    }
    fn positive(&self, k: Key) -> Checked<f64> {
        let x = self.number(k)?;
        if x > 0. {
            Ok(x)
        } else {
            Err(invalid(k, "此量必须大于零。"))
        }
    }
    fn nonnegative(&self, k: Key) -> Checked<f64> {
        let x = self.number(k)?;
        if x >= 0. {
            Ok(x)
        } else {
            Err(invalid(k, "此量不能为负。"))
        }
    }
    fn option(&self, k: Key, allowed: &[Key]) -> Checked<&str> {
        self.0[k]
            .as_str()
            .filter(|s| allowed.contains(s))
            .ok_or_else(|| invalid(k, "请选择当前模型支持的配置。"))
    }
}

#[derive(Serialize)]
struct Answer {
    ok: bool,
    values: BTreeMap<Key, f64>,
    vectors: BTreeMap<Key, C>,
    notes: Vec<Key>,
}
impl Answer {
    fn new() -> Self {
        Self {
            ok: true,
            values: BTreeMap::new(),
            vectors: BTreeMap::new(),
            notes: Vec::new(),
        }
    }
    fn check(&mut self, kvl: f64, kcl: f64, balance: f64) -> Checked<()> {
        self.values.extend([
            ("kvlError", kvl.abs()),
            ("kclError", kcl.abs()),
            ("balanceError", balance),
        ]);
        if kvl.abs() >= 1e-8 || kcl.abs() >= 1e-8 || balance.abs() > 1e-6 {
            return Err(Diagnostic {
                ok: false,
                field: "residual",
                code: "RESIDUAL_FAILED",
                message: "电压、电流或功率闭合超差，请核对参数量级。",
            });
        }
        Ok(())
    }
    fn efficiency(&mut self, p_in: f64, p_out: f64) {
        self.values.insert("totalInput", p_in);
        if p_in > 0. && p_out >= 0. {
            self.values.insert("efficiency", p_out / p_in);
        } else {
            self.notes
                .push("总输入非正或轴端需外部供能，此处不计算电动效率。");
        }
    }
}

fn solve(input: &str) -> Checked<Answer> {
    let p = Input(serde_json::from_str(input).map_err(|_| invalid("input", "无法读取电气输入。"))?);
    if p.0.get("mode").is_some() {
        p.option("mode", &["motor"])?;
    }
    let mut a = Answer::new();
    match p.option("family", &["dc", "im", "sm", "tx"])? {
        "dc" => motors::dc(&p, &mut a)?,
        "im" => motors::induction(&p, &mut a)?,
        "sm" => synchronous::solve(&p, &mut a)?,
        _ => transformer::solve(&p, &mut a)?,
    }
    if !a.values.values().all(|v| v.is_finite())
        || !a
            .vectors
            .values()
            .all(|v| v.0.is_finite() && v.1.is_finite())
    {
        return Err(invalid(
            "input",
            "计算超出可表示范围，请核对单位及参数量级。",
        ));
    }
    Ok(a)
}

/// A self-contained request yields either a complete result or one actionable diagnostic.
pub fn solve_json(input: &str) -> String {
    match solve(input) {
        Ok(out) => serde_json::to_string(&out),
        Err(error) => serde_json::to_string(&error),
    }
    .unwrap_or_else(|_| r#"{"ok":false,"field":"result","message":"无法序列化结果。"}"#.into())
}
