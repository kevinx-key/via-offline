//! Embeds the application icon and version metadata into the launcher binary.
//!
//! `rc.exe` is not always on PATH (it ships with the Windows SDK), so look for it
//! in the usual locations and prepend it before handing over to `winres`.

use std::env;
use std::path::{Path, PathBuf};

fn main() {
    println!("cargo:rerun-if-changed=../packaging/icon.ico");
    println!("cargo:rerun-if-changed=build.rs");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }

    if let Some(dir) = find_rc() {
        let path = env::var("PATH").unwrap_or_default();
        env::set_var("PATH", format!("{};{}", dir.display(), path));
    }

    let version = env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "0.0.0".into());
    let mut res = winres::WindowsResource::new();
    // 在 macOS 上用 llvm-rc 冒充 rc.exe 时，winres 需要显式 toolkit 目录才找得到
    if let Ok(explicit) = env::var("RC_PATH") {
        if let Some(dir) = Path::new(&explicit).parent() {
            res.set_toolkit_path(dir.to_str().unwrap_or(""));
        }
    }
    res.set_icon("../packaging/icon.ico");
    res.set("FileDescription", "VIA-Offline-KS launcher");
    res.set("ProductName", "VIA-Offline-KS");
    res.set("OriginalFilename", "VIA-Offline-KS.exe");
    res.set("LegalCopyright", "GPL-3.0 - K Star Studio");
    res.set("FileVersion", &format!("{version}.0"));
    res.set("ProductVersion", &format!("{version}.0"));
    match res.compile() {
        Ok(()) => {}
        Err(error) => {
            // 交叉编译（macOS + llvm-rc）时 winres 的 msvc 路径调不动 rc.exe；
            // 用 RC_PATH 自己调一次，把生成的 resource.rc 编译成 resource.lib 再链接。
            let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
            let out_dir = env::var("OUT_DIR").unwrap_or_default();
            let rc_file = Path::new(&out_dir).join("resource.rc");
            let rc_lib = Path::new(&out_dir).join("resource.lib");
            let mut ok = false;
            if let Ok(rc) = env::var("RC_PATH") {
                if rc_file.is_file() {
                    // llvm-rc 在 macOS 上把以 "/" 开头的绝对路径当选项 → 输入/输出都用相对路径（cwd=manifest）。
                    let rel = |p: &Path| p.strip_prefix(manifest).unwrap_or(p).to_path_buf();
                    let (rc_rel, lib_rel) = (rel(&rc_file), rel(&rc_lib));
                    let mut cmd = std::process::Command::new(&rc);
                    cmd.current_dir(manifest)
                        .arg("/I")
                        .arg(".")
                        .arg(format!("/fo{}", lib_rel.display()))
                        .arg(&rc_rel);
                    if let Ok(st) = cmd.output() {
                        if st.status.success() && rc_lib.is_file() {
                            println!("cargo:rustc-link-search=native={out_dir}");
                            println!("cargo:rustc-link-lib=dylib=resource");
                            ok = true;
                        } else {
                            println!(
                                "cargo:warning=rc fallback failed: {}",
                                String::from_utf8_lossy(&st.stderr)
                            );
                        }
                    }
                }
            }
            if !ok {
                // A missing icon must not break the build; the exe just keeps the default one.
                println!("cargo:warning=could not embed Windows resources: {error}");
            }
        }
    }
}

fn find_rc() -> Option<PathBuf> {
    if let Ok(explicit) = env::var("RC_PATH") {
        let path = PathBuf::from(explicit);
        if let Some(dir) = path.parent() {
            return Some(dir.to_path_buf());
        }
    }
    for var in ["ProgramFiles(x86)", "ProgramFiles"] {
        let Ok(root) = env::var(var) else { continue };
        let kits = Path::new(&root).join("Windows Kits").join("10").join("bin");
        if let Some(found) = newest_child_with(&kits, Path::new("x64").join("rc.exe")) {
            return found.parent().map(|p| p.to_path_buf());
        }
    }
    let path = env::var_os("PATH")?;
    env::split_paths(&path)
        .find(|dir| dir.join("rc.exe").is_file())
}

fn newest_child_with(dir: &Path, rel: impl AsRef<Path>) -> Option<PathBuf> {
    let mut versions: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.join(rel.as_ref()).is_file())
        .collect();
    versions.sort();
    versions.pop().map(|dir| dir.join(rel.as_ref()))
}
