//! The host owns one instance per worker. Input bytes are written exactly once
//! to the reserved buffer. Read-only result slices expire on the next run.
use crate::{Engine, Grid, Solution};
use serde::Deserialize;
use serde_json::{json, Value};
use std::cell::RefCell;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn field_stage(index: u32);
}

#[derive(Deserialize)]
struct Request {
    grid: Grid,
    currents: Vec<f64>,
}

#[derive(Default)]
struct Session {
    bytes: Vec<u8>,
    engine: Engine,
    last: Option<Solution>,
}

thread_local! {static SESSION:RefCell<Session>=RefCell::new(Session::default());}

fn slice<T>(values: &[T]) -> [usize; 2] {
    [values.as_ptr() as usize, std::mem::size_of_val(values)]
}

impl Session {
    fn solve(&mut self) -> Value {
        self.last = None;
        let Ok(request) = serde_json::from_slice::<Request>(&self.bytes) else {
            return json!({"error":"网格或载流区参数格式无效。"});
        };
        // SAFETY: host import posts stage numbers only. It may not call back
        // into this session or access any buffers until this run returns.
        match self
            .engine
            .run(&request.grid, &request.currents, |s| unsafe {
                field_stage(s)
            }) {
            Ok(field) => {
                let mesh = self.engine.mesh().unwrap();
                let meta = json!({
                    "xy":slice(&mesh.xy),"tri":slice(&mesh.tri),"tags":slice(&mesh.tags),
                    "az":slice(&field.az),"b":slice(&field.b),"areas":mesh.volumes,
                    "currents":field.currents,"reused":field.reused,"residual":field.residual
                });
                self.last = Some(field);
                meta
            }
            Err(err) => json!({"error":err.0}),
        }
    }
}

#[no_mangle]
pub extern "C" fn field_reserve(len: usize) -> *mut u8 {
    if len > 12 * 1024 * 1024 {
        return std::ptr::null_mut();
    }
    SESSION.with_borrow_mut(|s| {
        s.bytes.resize(len, 0);
        s.bytes.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn field_run() -> *const u8 {
    SESSION.with_borrow_mut(|s| {
        let meta = s.solve();
        s.bytes.clear();
        serde_json::to_writer(&mut s.bytes, &meta).unwrap();
        s.bytes.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn field_size() -> usize {
    SESSION.with_borrow(|s| s.bytes.len())
}
