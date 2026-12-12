// Thin shell: holds the connection to belayd and relays protocol v1 lines (one JSON object per line) to and from the UI.
// No product logic lives here (ADR 0001, 0045). belayd's Unix socket is the transport today; Windows needs loopback TCP + token (T-10).
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(unix)]
type Conn = std::os::unix::net::UnixStream;

#[derive(Default)]
struct Link {
    writer: Mutex<Option<Conn>>,
}

/// BELAY_SOCKET wins (tests, headless state dirs); otherwise where the Mac app keeps it.
fn socket_path() -> PathBuf {
    if let Ok(p) = std::env::var("BELAY_SOCKET") {
        return PathBuf::from(p);
    }
    let home = std::env::var("HOME").unwrap_or_default();
    PathBuf::from(home).join("Library/Application Support/Belay/belayd.sock")
}

#[cfg(unix)]
fn pump(app: AppHandle, link: Arc<Link>) {
    loop {
        match Conn::connect(socket_path()) {
            Ok(stream) => {
                if let Ok(w) = stream.try_clone() {
                    *link.writer.lock().unwrap() = Some(w);
                }
                let _ = app.emit("belayd-status", true);
                for line in BufReader::new(stream).lines() {
                    match line {
                        Ok(l) => {
                            let _ = app.emit("belayd-line", l);
                        }
                        Err(_) => break,
                    }
                }
                *link.writer.lock().unwrap() = None;
                let _ = app.emit("belayd-status", false);
            }
            Err(_) => {}
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

#[cfg(not(unix))]
fn pump(app: AppHandle, _link: Arc<Link>) {
    // UNVERIFIED / not built yet: waits for T-10 (loopback TCP + token).
    let _ = app.emit("belayd-status", false);
}

#[tauri::command]
fn belayd_send(link: State<'_, Arc<Link>>, line: String) -> Result<(), String> {
    if line.contains('\n') {
        return Err("one message per call".into());
    }
    let mut guard = link.writer.lock().unwrap();
    #[cfg(unix)]
    {
        let w = guard.as_mut().ok_or("not connected to belayd")?;
        w.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        w.write_all(b"\n").map_err(|e| e.to_string())
    }
    #[cfg(not(unix))]
    {
        let _ = (&mut guard, line);
        Err("not connected to belayd".into())
    }
}

#[tauri::command]
fn belayd_connected(link: State<'_, Arc<Link>>) -> bool {
    link.writer.lock().unwrap().is_some()
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let link = Arc::new(Link::default());
            app.manage(link.clone());
            let handle = app.handle().clone();
            std::thread::spawn(move || pump(handle, link));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![belayd_send, belayd_connected])
        .run(tauri::generate_context!())
        .expect("error while running Belay");
}
