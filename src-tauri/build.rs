fn main() {
    let revision = std::process::Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|| "source".into());
    let time = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    println!("cargo:rustc-env=SIDELIT_BUILD_ID={revision}-{time}");
    println!("cargo:rerun-if-changed=src");
    println!("cargo:rerun-if-changed=../src");
    println!("cargo:rerun-if-changed=../extensions");
    println!("cargo:rerun-if-changed=../skills");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str() {
            "aarch64" => "arm64",
            "x86_64" => "x86_64",
            _ => panic!("Unsupported Mac architecture"),
        };
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        let object = out.join("mac_reader.o");
        assert!(std::process::Command::new("xcrun")
            .args([
                "--sdk",
                "macosx",
                "clang",
                "-fobjc-arc",
                "-O2",
                "-arch",
                arch,
                "-mmacosx-version-min=15.0",
                "-c",
                "src/mac_reader.m",
                "-o"
            ])
            .arg(&object)
            .status()
            .expect("compile Mac reader")
            .success());
        assert!(std::process::Command::new("xcrun")
            .args(["ar", "rcs"])
            .arg(out.join("libmac_reader.a"))
            .arg(object)
            .status()
            .expect("archive Mac reader")
            .success());
        println!("cargo:rustc-link-search=native={}", out.display());
        println!("cargo:rustc-link-lib=static=mac_reader");
        println!("cargo:rustc-link-lib=framework=AppKit");
    }
    tauri_build::build()
}
