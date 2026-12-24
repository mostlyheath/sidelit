//! Conformance probe only. Swift owns the connection, path grant and reply
//! storage. Rust drives chunk offsets and validates replies before delivery.
use serde_json::{Map, Value};
use std::ffi::{c_char, c_void, CStr};

type Request = extern "C" fn(*mut c_void, usize, *mut usize) -> *const u8;
type Accept = extern "C" fn(*mut c_void, *const u8, usize);

/// # Safety
/// The caller must keep context and NUL-terminated strings alive for the call.
/// Each non-null request result must reference length readable bytes until
/// the next request. Neither callback may unwind or retain borrowed pointers.
#[no_mangle]
pub unsafe extern "C" fn sidelit_probe_read(
    context: *mut c_void,
    path: *const c_char,
    previous_hash: *const c_char,
    pdf: i32,
    request: Request,
    accept: Accept,
) -> i32 {
    if path.is_null() || previous_hash.is_null() || context.is_null() {
        return 0;
    }
    let (Ok(path), Ok(hash)) = (
        unsafe { CStr::from_ptr(path) }.to_str(),
        unsafe { CStr::from_ptr(previous_hash) }.to_str(),
    ) else {
        return 0;
    };
    let reply = |offset| -> Result<Map<String, Value>, ()> {
        let mut length = 0;
        let ptr = request(context, offset, &mut length);
        if ptr.is_null() || length > 2 * 1024 * 1024 {
            return Err(());
        }
        let bytes = unsafe { std::slice::from_raw_parts(ptr, length) };
        let fields: Map<String, Value> = serde_json::from_slice(bytes).map_err(|_| ())?;
        if fields.get("v").and_then(Value::as_u64) != Some(1) || fields.contains_key("error") {
            return Err(());
        }
        Ok(fields)
    };
    let bytes = match pdf {
        1 if hash.is_empty() => sidelit_client::pdf::assemble(path, reply).ok(),
        0 => match sidelit_client::read_text(path, (!hash.is_empty()).then_some(hash), |_, _| {
            reply(0)
        }) {
            Ok(Some(snapshot)) => Some(snapshot.text.into_bytes()),
            Ok(None) => return 2,
            Err(_) => None,
        },
        _ => None,
    };
    if let Some(bytes) = bytes {
        accept(context, bytes.as_ptr(), bytes.len());
        1
    } else {
        0
    }
}
