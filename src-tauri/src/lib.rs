use rand::{distributions::Alphanumeric, Rng};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::{process::CommandChild, process::CommandEvent, ShellExt};

struct SidecarState(Arc<Mutex<Option<CommandChild>>>);

fn launch_pending_update_if_present(config_dir: &PathBuf) {
    #[cfg(target_os = "windows")]
    let script_path = config_dir.join("updates").join("pending-install.ps1");
    #[cfg(not(target_os = "windows"))]
    let script_path = config_dir.join("updates").join("pending-install.sh");

    if !script_path.is_file() {
        return;
    }

    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-File",
        ])
        .arg(&script_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
        if let Err(err) = cmd.spawn() {
            eprintln!("[updater] failed to spawn pending update script: {}", err);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = Command::new("/bin/bash");
        cmd.arg(&script_path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(unix)]
        cmd.process_group(0);
        let _ = cmd.spawn();
    }
}

fn generate_session_token() -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(48)
        .map(char::from)
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sidecar_child: Arc<Mutex<Option<CommandChild>>> = Arc::new(Mutex::new(None));
    let sidecar_for_exit = sidecar_child.clone();
    let config_dir_state: Arc<Mutex<Option<PathBuf>>> = Arc::new(Mutex::new(None));
    let config_dir_for_exit = config_dir_state.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(SidecarState(sidecar_child.clone()))
        .setup(move |app| {
            let token = generate_session_token();
            let app_handle = app.handle().clone();

            // Resolve native OS config directory via Tauri's PathResolver
            let app_config_dir_path = app.path().app_config_dir().ok();
            if let Some(ref p) = app_config_dir_path {
                *config_dir_state.lock().unwrap() = Some(p.clone());
            }
            let app_config_dir = app_config_dir_path.map(|p| p.to_string_lossy().to_string());

            // Spawn the compiled SvelteKit server binary
            let mut sidecar_cmd = app
                .shell()
                .sidecar("astrolabe-server")
                .expect("failed to create `astrolabe-server` binary command")
                .env("HOST", "127.0.0.1")
                .env("PORT", "0")
                .env("BODY_SIZE_LIMIT", "Infinity")
                .env("APP_SESSION_TOKEN", &token);

            if let Some(config_dir) = app_config_dir {
                sidecar_cmd = sidecar_cmd.env("ASTROLABE_CONFIG_DIR", config_dir);
            }

            let (mut rx, child) = sidecar_cmd
                .spawn()
                .expect("Failed to spawn SvelteKit sidecar");

            *sidecar_child.lock().unwrap() = Some(child);

            // Listen for the sidecar printing "READY:<port>" on stdout
            let token_clone = token.clone();
            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line_bytes) => {
                            let line = String::from_utf8_lossy(&line_bytes);
                            let trimmed = line.trim();
                            if let Some(port_str) = trimmed.strip_prefix("READY:") {
                                if let Ok(port) = port_str.parse::<u16>() {
                                    let auth_url = format!(
                                        "http://127.0.0.1:{}/__tauri_auth?token={}",
                                        port, token_clone
                                    );
                                    let url = auth_url.parse().unwrap();

                                    WebviewWindowBuilder::new(
                                        &app_handle,
                                        "main",
                                        WebviewUrl::External(url),
                                    )
                                    .title("Astrolabe Bench")
                                    .inner_size(1200.0, 800.0)
                                    .build()
                                    .expect("Failed to build main WebView window");
                                }
                            } else if trimmed == "QUIT_FOR_UPDATE" {
                                app_handle.exit(0);
                            } else {
                                println!("[sveltekit] {}", trimmed);
                            }
                        }
                        CommandEvent::Stderr(line_bytes) => {
                            eprintln!(
                                "[sveltekit err] {}",
                                String::from_utf8_lossy(&line_bytes).trim()
                            );
                        }
                        CommandEvent::Terminated(payload) => {
                            eprintln!("[sveltekit] terminated with code: {:?}", payload.code);
                            break;
                        }
                        _ => {}
                    }
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(move |_app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(child) = sidecar_for_exit.lock().unwrap().take() {
                let _ = child.kill();
            }
            if let Some(config_dir) = config_dir_for_exit.lock().unwrap().clone() {
                launch_pending_update_if_present(&config_dir);
            }
        }
    });
}
