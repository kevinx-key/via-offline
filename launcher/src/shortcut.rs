//! First-run shortcuts: always ensure a Start-menu entry, and on the first run
//! ask the user once whether to create a desktop shortcut.
//!
//! The app is a single-file portable exe: if the user deletes it (or just
//! forgets where it is) there is nothing in the Start menu to find it again.
//! So on every launch we make sure `%APPDATA%\Microsoft\Windows\Start Menu\
//! Programs\VIA 离线版.lnk` exists, and the first time we run we ask once:
//! "是否在桌面创建快捷方式？".

use std::path::Path;


pub fn ensure(exe: &Path, root: &Path) {
    #[cfg(windows)]
    {
        imp::ensure(exe, root);
    }
    #[cfg(not(windows))]
    {
        let _ = (exe, root);
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    /// 标记文件：问过就不再问。
    const FIRST_RUN_MARKER: &str = ".first-run-shortcut-asked";
    const LINK_NAME: &str = "VIA 离线版.lnk";
    const SHORTCUT_DESC: &str = "VIA 离线版 (K-STAR)";
    use std::env;
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;

    pub fn ensure(exe: &Path, root: &Path) {
        // 1) Start menu: every launch, if missing.
        if let Some(dir) = start_menu_programs() {
            let lnk = dir.join(LINK_NAME);
            if !lnk.exists() {
                create_lnk(&lnk, exe);
            }
        }

        // 2) Desktop shortcut: ask once on the very first run.
        let marker = root.join(FIRST_RUN_MARKER);
        if marker.exists() {
            return;
        }
        let yes = ask_yes_no(
            "VIA 离线版",
            "首次运行：是否在桌面创建「VIA 离线版」快捷方式？\n\n（不管选哪个，开始菜单里都会放好「VIA 离线版」，以后随时能找到。）",
        );
        if yes {
            if let Some(desk) = desktop_dir() {
                create_lnk(&desk.join(LINK_NAME), exe);
            }
        }
        let _ = fs::write(&marker, b"1");
    }

    fn start_menu_programs() -> Option<PathBuf> {
        let appdata = env::var_os("APPDATA")?;
        let dir = PathBuf::from(appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs");
        if dir.is_dir() {
            Some(dir)
        } else {
            None
        }
    }

    fn desktop_dir() -> Option<PathBuf> {
        use windows_sys::Win32::UI::Shell::SHGetFolderPathW;
        const CSIDL_DESKTOPDIRECTORY: i32 = 0x0010;
        let mut buf = [0u16; 260];
        let hr = unsafe {
            SHGetFolderPathW(
                std::ptr::null_mut(),
                CSIDL_DESKTOPDIRECTORY,
                std::ptr::null_mut(),
                0,
                buf.as_mut_ptr(),
            )
        };
        if hr == 0 {
            let n = buf.iter().position(|&c| c == 0).unwrap_or(0);
            if n > 0 {
                return Some(PathBuf::from(String::from_utf16_lossy(&buf[..n])));
            }
        }
        let profile = env::var_os("USERPROFILE")?;
        let fallback = PathBuf::from(profile).join("Desktop");
        if fallback.is_dir() {
            Some(fallback)
        } else {
            None
        }
    }

    fn ask_yes_no(title: &str, text: &str) -> bool {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            MessageBoxW, IDYES, MB_ICONQUESTION, MB_SETFOREGROUND, MB_YESNO,
        };
        let text: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let title: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
        let res = unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                text.as_ptr(),
                title.as_ptr(),
                MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND,
            )
        };
        res == IDYES
    }

    /// 用 PowerShell 的 WScript.Shell 建 .lnk（编码 UTF-16LE → -EncodedCommand 避免引号转义问题）。
    fn create_lnk(lnk: &Path, exe: &Path) {
        let exe_s = ps_quote(&exe.display().to_string());
        let workdir = exe
            .parent()
            .map(|p| ps_quote(&p.display().to_string()))
            .unwrap_or_else(|| "''".to_string());
        let script = format!(
            "$w = New-Object -ComObject WScript.Shell; \
             $s = $w.CreateShortcut('{}'); \
             $s.TargetPath = '{}'; \
             $s.WorkingDirectory = {}; \
             $s.IconLocation = '{},0'; \
             $s.Description = '{}'; \
             $s.Save()",
            ps_quote(&lnk.display().to_string()),
            exe_s,
            workdir,
            exe_s,
            ps_quote(SHORTCUT_DESC),
        );
        let b64 = base64(&utf16le(&script));
        let mut cmd = Command::new("powershell");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &b64,
        ]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let _ = cmd.status();
    }

    use super::{base64, ps_quote, utf16le};
}

fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

fn utf16le(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() * 2);
    for u in s.encode_utf16() {
        out.extend_from_slice(&u.to_le_bytes());
    }
    out
}

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(T[((n >> 18) & 63) as usize] as char);
        out.push(T[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            T[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            T[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_known_vectors() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn ps_quote_escapes_single_quotes() {
        assert_eq!(ps_quote("C:\\a\\b.lnk"), "'C:\\a\\b.lnk'");
        assert_eq!(ps_quote("it's"), "'it''s'");
    }

    #[test]
    fn utf16le_len() {
        assert_eq!(utf16le("ab").len(), 4);
    }
}
