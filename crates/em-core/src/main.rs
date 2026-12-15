//! Export a reproducible teaching sweep to stdout, or to an explicit output file.
use em_core::{solve, Case, Machine};
use std::{
    env, fs,
    io::{self, Write},
};

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if !(2..=3).contains(&args.len()) {
        return Err("Usage: em-core MACHINE.json CASE.json [RESULT.json]".into());
    }
    let m: Machine = serde_json::from_slice(&fs::read(&args[0])?)?;
    let c: Case = serde_json::from_slice(&fs::read(&args[1])?)?;
    let mut data = serde_json::to_vec_pretty(&solve(&m, &c)?)?;
    data.push(b'\n');
    if let Some(out) = args.get(2) {
        if out == &args[0] || out == &args[1] {
            return Err("OUTPUT_CONFLICT".into());
        }
        fs::write(out, data)?;
    } else {
        io::stdout().write_all(&data)?
    }
    Ok(())
}
fn main() {
    if let Err(err) = run() {
        eprintln!("{err}");
        std::process::exit(2)
    }
}
