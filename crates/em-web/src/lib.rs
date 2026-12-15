//! One request at a time per worker. The caller copies the response bytes
//! before reserving the next input buffer. No raw host pointers are accepted.
use std::cell::RefCell;
thread_local! {
    static DATA: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn reserve(length: usize) -> *mut u8 {
    if length == 0 || length > 4 << 20 {
        return std::ptr::null_mut();
    }
    DATA.with_borrow_mut(|buf| {
        buf.resize(length, 0);
        buf.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn solve() -> *const u8 {
    DATA.with_borrow_mut(|buf| {
        let input = std::str::from_utf8(buf).unwrap_or("");
        *buf = em_steady::solve_json(input).into_bytes();
        buf.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn size() -> usize {
    DATA.with_borrow(Vec::len)
}
