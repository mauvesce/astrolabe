use rand::{distributions::Alphanumeric, Rng};
use std::sync::{Arc, Mutex};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::{process::CommandChild, process::CommandEvent, ShellExt};

struct SidecarState(Arc<Mutex<Option<CommandChild>>>);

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

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(SidecarState(sidecar_child.clone()))
        .setup(move |app| {
            let token = generate_session_token();
            let app_handle = app.handle().clone();

            // Resolve native OS config directory via Tauri's PathResolver
            let app_config_dir = app
                .path()
                .app_config_dir()
                .ok()
                .map(|p| p.to_string_lossy().to_string());

            // Spawn the compiled SvelteKit server binary
            let mut sidecar_cmd = app
                .shell()
                .sidecar("astrolabe-server")
                .expect("failed to create `astrolabe-server` binary command")
                .env("HOST", "127.0.0.1")
                .env("PORT", "0")
                .env("APP_SESSION_TOKEN", &token)
                .env("ORIGIN", "http://127.0.0.1");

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
                                    .expect("Failed to build main WebView window")
                                    .open_devtools();
                                }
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
        }
    });
}
