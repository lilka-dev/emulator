extern crate self as lilka_emulator;
#[cfg(feature = "desktop")]
pub mod app;
#[cfg(feature = "desktop")]
pub mod audio_output;
#[cfg(feature = "desktop")]
pub mod controls;
pub mod firmware;
#[cfg(feature = "desktop")]
pub mod headless;
#[cfg(feature = "desktop")]
pub mod preferences;
#[cfg(feature = "desktop")]
pub mod profiles;
#[cfg(feature = "desktop")]
pub mod qemu_live;
#[cfg(feature = "desktop")]
pub mod radio;
pub mod storage;
#[cfg(feature = "web")]
pub mod web;
pub use lilka_board::{devices, hardware};

/// Fixes applications the running firmware wrote to flash itself (OTA, multiboot).
/// The engine calls it on reset; returns whether `flash` changed.
///
/// # Safety
/// `flash` must point to `size` writable bytes nothing else accesses during the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lilka_flash_prepare(flash: *mut u8, size: usize) -> bool {
    // The board reserves the widened table's RAM only when this is set at start.
    if std::env::var("LILKA_QEMU_KEIRA_VFS16").as_deref() != Ok("1") {
        return false;
    }
    let flash = unsafe { std::slice::from_raw_parts_mut(flash, size) };
    let wifi = std::env::var_os("LILKA_QEMU_WIFI_SSID").is_some();
    match firmware::compat::prepare(flash, wifi) {
        Ok(report) => report.changed,
        Err(error) => {
            eprintln!("Flash compatibility: {error:#}");
            false
        }
    }
}

#[cfg(feature = "desktop")]
#[unsafe(no_mangle)]
pub extern "C" fn lilka_desktop_main() -> i32 {
    match std::panic::catch_unwind(app::run) {
        Ok(Ok(())) => 0,
        Ok(Err(error)) => {
            eprintln!("{error:#}");
            1
        }
        Err(_) => 1,
    }
}
