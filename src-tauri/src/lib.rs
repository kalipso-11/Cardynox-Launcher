mod scanner;
mod steam;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri_plugin_dialog::DialogExt;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{
    menu::{CheckMenuItem, CheckMenuItemBuilder, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, WebviewWindow,
    WebviewWindowBuilder, WebviewUrl, Wry,
};

// ---------------------------------------------------------------------------
// Win32: estilo de ventana (gadget tipo escritorio)
// ---------------------------------------------------------------------------

/// Marca la ventana como tool window (`WS_EX_TOOLWINDOW`): deja de aparecer en
/// Alt-Tab y en la lista "Apps" del Administrador de tareas — pasa a
/// "Procesos en segundo plano", como una skin de escritorio. No pierde
/// interactividad (clicks, drag e inputs siguen funcionando igual).
///
/// `skipTaskbar` de Tauri solo quita el botón de la barra de tareas
/// (`ITaskbarList::DeleteTab`); este flag es lo que realmente la saca de "Apps".
///
/// OJO: tao reescribe el ex-style COMPLETO cada vez que cambian los flags de
/// ventana — `show()`/`hide()`/minimizar disparan `SetWindowLongW(GWL_EXSTYLE,
/// ...)` (tao `window_state.rs`), lo que BORRA el TOOLWINDOW y re-agrega
/// `WS_EX_APPWINDOW` (la ventana no tiene padre → flag ON_TASKBAR siempre).
/// Esa reescritura ocurre en el event loop de tao ENTRE mensajes de ventana
/// (no se puede interceptar con un mensaje puntual: verificado que no llega
/// `WM_WINDOWPOSCHANGED` después). Por eso el guard re-afirma el estilo en
/// CADA mensaje que recibe el wndproc (read+compare barato) y además hay un
/// timer de respaldo (500 ms) para el caso de ventana idle sin mensajes.
#[cfg(windows)]
mod win32_window_style {
    use std::ffi::c_void;
    use std::ptr::null_mut;
    use std::sync::atomic::{AtomicPtr, Ordering};

    const GWL_WNDPROC: i32 = -4;
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
    const WS_EX_APPWINDOW: isize = 0x0004_0000;
    const STYLE_TIMER_ID: usize = 0xC4DD;
    const STYLE_TIMER_MS: u32 = 500;

    type WndProc = unsafe extern "system" fn(*mut c_void, u32, isize, isize) -> isize;

    #[link(name = "user32")]
    extern "C" {
        fn GetWindowLongPtrW(hwnd: *mut c_void, index: i32) -> isize;
        fn SetWindowLongPtrW(hwnd: *mut c_void, index: i32, value: isize) -> isize;
        fn SetTimer(hwnd: *mut c_void, id: usize, ms: u32, cb: *mut c_void) -> usize;
        fn CallWindowProcW(
            prev: WndProc,
            hwnd: *mut c_void,
            msg: u32,
            wp: isize,
            lp: isize,
        ) -> isize;
    }

    /// Wndproc original (tao lo usa GWL_USERDATA para su propio estado, así
    /// que el original se guarda acá, no en el UserData).
    static ORIG_WNDPROC: AtomicPtr<c_void> = AtomicPtr::new(null_mut());

    /// Re-afirma el ex-style "gadget": TOOLWINDOW puesto, APPWINDOW fuera.
    /// Idempotente: solo escribe si el estilo difiere (lectura+compare por
    /// mensaje es despreciable).
    unsafe fn enforce_style(hwnd: *mut c_void) {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let fixed = (ex | WS_EX_TOOLWINDOW) & !WS_EX_APPWINDOW;
        if fixed != ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, fixed);
        }
    }

    unsafe extern "system" fn style_guard(hwnd: *mut c_void, msg: u32, wp: isize, lp: isize) -> isize {
        // Re-afirma antes de cada mensaje: si tao reescribió el estilo entre
        // mensajes (show/hide/minimizar), esto lo corrige apenas llega el
        // siguiente mensaje. El timer cubre el caso idle.
        enforce_style(hwnd);
        let orig: WndProc = std::mem::transmute(ORIG_WNDPROC.load(Ordering::Relaxed));
        CallWindowProcW(orig, hwnd, msg, wp, lp)
    }

    /// Aplica `WS_EX_TOOLWINDOW` (y quita `WS_EX_APPWINDOW`) a la ventana de
    /// Tauri, y deja un guard (subclass + timer) que lo re-afirma siempre.
    pub fn apply(window: &tauri::WebviewWindow) {
        if let Ok(hwnd) = window.hwnd() {
            let h = hwnd.0;
            unsafe {
                enforce_style(h);
                // Subclass + timer (una sola vez por proceso). Si algo falla
                // (orig=0), queda al menos el estilo aplicado una vez.
                if ORIG_WNDPROC.load(Ordering::Relaxed).is_null() {
                    let orig = GetWindowLongPtrW(h, GWL_WNDPROC);
                    if orig != 0 {
                        ORIG_WNDPROC.store(orig as *mut c_void, Ordering::Relaxed);
                        SetWindowLongPtrW(h, GWL_WNDPROC, style_guard as WndProc as isize);
                        SetTimer(h, STYLE_TIMER_ID, STYLE_TIMER_MS, null_mut());
                    }
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod win32_window_style {
    pub fn apply(_window: &tauri::WebviewWindow) {}
}

/// Un juego listo para mostrarse en el carrusel.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    /// Id estable interno (p. ej. `steam-1245620`, `reg-GUID`, `dir-hash`).
    pub id: String,
    pub name: String,
    /// AppId de Steam si el juego viene de la librería (o demo). Para arte CDN.
    pub app_id: Option<String>,
    /// "steam" | "demo" | "registry" | "folder"
    pub source: String,
    /// Ruta directa al .exe (juegos no-Steam: registry, folder).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub launch_path: Option<String>,
    /// Carpeta de instalación (para current_dir al lanzar).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub install_dir: Option<String>,
}

/// Un juego agregado manualmente desde el botón “Agregar” del gadget.
/// Se persiste en `GadgetConfig.manual_games`; `list_games()` lo convierte en `Game`.
#[derive(Serialize, Deserialize, Clone)]
struct ManualGame {
    /// Id determinístico (`manual-<hash(exe)>`): re-agregar el mismo .exe
    /// actualiza el nombre en vez de duplicar la tarjeta.
    id: String,
    /// Nombre visible elegido por el usuario (editable desde Detalles).
    name: String,
    /// Ruta completa al .exe del juego.
    exe: String,
}

/// Un juego que el usuario "sacó" del launcher: se persiste con metadatos
/// (nombre, fuente, exe, carpeta, appid) para listarlos en "Juegos bloqueados"
/// y poder re-habilitarlos comprobando si siguen instalados. El escáner los
/// descarta por `id`. NO toca lo instalado.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BlockedGame {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exe: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub install_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
}

/// Deserializa `blocked_games` tolerando el esquema legado (array de ids en
/// texto) y el nuevo (array de objetos). Sin ruta/appid → se re-habilita directo.
fn deserialize_blocked_games<'de, D>(d: D) -> Result<Vec<BlockedGame>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let v = serde_json::Value::deserialize(d)?;
    let arr = match v.as_array() {
        Some(a) => a,
        None => return Ok(Vec::new()),
    };
    arr.iter()
        .map(|item| match item {
            serde_json::Value::String(id) => Ok(BlockedGame {
                id: id.clone(),
                name: id.clone(),
                source: "unknown".into(),
                exe: None,
                install_dir: None,
                app_id: None,
            }),
            obj => serde_json::from_value(obj.clone()).map_err(serde::de::Error::custom),
        })
        .collect()
}

/// Hash estable y simple (djb2) sobre los bytes de `s`. No necesita semilla:
/// solo sirve para un id corto y determinístico por ruta de ejecutable.
fn stable_hash(s: &str) -> u32 {
    let mut h: u32 = 5381;
    for b in s.bytes() {
        h = h.wrapping_mul(33) ^ (b as u32);
    }
    h
}

// ---------------------------------------------------------------------------
// Commands expuestos al frontend (ui/app.js)
// ---------------------------------------------------------------------------

/// Escaneo completo (síncrono): Steam + registro Windows + launchers externos
/// + scan_roots + manuales, con dedups, renames, overrides y blocklist.
/// Si no hay Steam (o está vacía), incluye una lista demo como respaldo.
fn collect_games(app: &tauri::AppHandle) -> Vec<Game> {
    let cfg = load_config(app);

    // 1) Steam.
    let mut games = steam::scan();
    if games.is_empty() {
        games = steam::demo_games();
    }

    // 2) Launchers específicos (Epic, GOG, EA, Ubisoft, Battle.net, Rockstar,
    //    Amazon, itch, Heroic, Xbox, carpetas Games).
    let ext_games = scanner::scan_all_external();
    if !ext_games.is_empty() {
        games.extend(ext_games);
    }

    // 3) Scan de directorios configurados (juegos sueltos, emuladores).
    if !cfg.scan_roots.is_empty() {
        let dir_games = scanner::scan_directories(&cfg.scan_roots);
        if !dir_games.is_empty() {
            games.extend(dir_games);
        }
    }

    // 4) Cross-dedup: si un juego externo coincide con uno de Steam por nombre
    //    normalizado, se prioriza el de Steam (tiene datos más ricos + steam://).
    let steam_names: std::collections::HashSet<String> = games.iter()
        .filter(|g| g.source.to_lowercase() == "steam" || g.source.to_lowercase() == "demo")
        .map(|g| normalize_name(&g.name))
        .collect();
    games.retain(|g| {
        let is_external = g.app_id.is_none();
        if !is_external { return true; }
        // Descartar juegos en carpetas steamapps (Steam ya los cubre).
        if let Some(dir) = &g.install_dir {
            if dir.to_lowercase().contains("steamapps\\common") || dir.to_lowercase().contains("steamapps/common") {
                return false;
            }
        }
        // Descartar por nombre duplicado con Steam.
        !steam_names.contains(&normalize_name(&g.name))
    });

    // 4b) Juegos agregados manualmente. Se descartan si ya hay un juego
    //     detectado con: el mismo .exe (base o efectivo con override), el mismo
    //     nombre normalizado, o la misma carpeta de instalación (el .exe manual
    //     dentro de la carpeta del juego detectado = el mismo juego: el scanner
    //     suele encontrar el .exe real en subcarpetas como `bin\`, mientras el
    //     manual apunta a otro .exe de la raíz). Se gana el detectado, para no
    //     duplicar la tarjeta.
    for m in &cfg.manual_games {
        // .exe "efectivo" del manual (con override si lo tiene). Dos tarjetas
        // que terminan apuntando al mismo .exe son el mismo juego.
        let m_exe_base = m.exe.to_lowercase();
        let m_exe_eff = cfg
            .launch_overrides
            .get(&m.id)
            .cloned()
            .unwrap_or_else(|| m.exe.clone())
            .to_lowercase();
        let name_n = normalize_name(&m.name);
        let manual_dir = std::path::Path::new(&m.exe)
            .parent()
            .map(|p| p.to_string_lossy().trim_end_matches(['\\', '/']).to_lowercase())
            .unwrap_or_default();
        let conflict = games.iter().any(|g| {
            let g_exe_base = g.launch_path.clone().unwrap_or_default().to_lowercase();
            let g_exe_eff = cfg
                .launch_overrides
                .get(&g.id)
                .cloned()
                .unwrap_or_default()
                .to_lowercase();
            [m_exe_base.as_str(), m_exe_eff.as_str()].iter().any(|me| {
                !g_exe_base.is_empty() && (g_exe_base == *me || g_exe_eff == *me)
            })
            || normalize_name(&g.name) == name_n
            || g.install_dir
                .as_ref()
                .map(|d| {
                    let dl = d.trim_end_matches(['\\', '/']).to_lowercase();
                    manual_dir == dl || manual_dir.starts_with(&format!("{dl}\\"))
                })
                .unwrap_or(false)
        });
        if conflict {
            continue;
        }
        games.push(Game {
            id: m.id.clone(),
            name: m.name.clone(),
            app_id: None,
            source: "manual".into(),
            launch_path: Some(m.exe.clone()),
            install_dir: std::path::Path::new(&m.exe)
                .parent()
                .map(|p| p.to_string_lossy().to_string()),
        });
    }

    // 5) Aplicar renombres personalizados y overrides de ejecutable.
    //    Steam: clave = app_id ("1245620"). No-Steam: clave = id ("epic-a1b2c3d4").
    for game in &mut games {
        let key = match &game.app_id {
            Some(ref aid) => aid.clone(),
            None => game.id.clone(),
        };
        if let Some(custom) = cfg.renames.get(&key) {
            game.name = custom.clone();
        }
        // No-Steam: permite cambiar el .exe al que apunta (clave = id).
        // No aplica a Steam: ahí el lanzamiento siempre va por steam://.
        if game.app_id.is_none() {
            if let Some(exe) = cfg.launch_overrides.get(&game.id) {
                game.launch_path = Some(exe.clone());
            }
        }
    }

    // 6) Quitar los juegos que el usuario sacó del launcher (blocklist
    //    persistente). Se filtra por:
    //    - id: la misma tarjeta sigue oculta.
    //    - .exe: si se re-detecta con otro id (el escáner ahora busca más a
    //      fondo o en otro disco), sigue oculto.
    //    - carpeta de instalación: si el scan halla otro .exe del mismo juego
    //      en la misma carpeta (p. ej. el exe real en una subcarpeta "bin"),
    //      también sigue oculto. Los juegos manuales (acción explícita del
    //      usuario) quedan exentos de la regla de carpeta.
    if !cfg.blocked_games.is_empty() {
        let blocked_ids: std::collections::HashSet<&str> =
            cfg.blocked_games.iter().map(|b| b.id.as_str()).collect();
        let blocked_exes: std::collections::HashSet<String> = cfg
            .blocked_games
            .iter()
            .filter_map(|b| b.exe.as_deref())
            .map(|e| e.to_lowercase())
            .collect();
        let blocked_dirs: Vec<String> = cfg
            .blocked_games
            .iter()
            .filter_map(|b| b.install_dir.as_deref())
            .map(|d| d.trim_end_matches(['\\', '/']).to_lowercase())
            .filter(|d| !d.is_empty())
            .collect();
        games.retain(|g| {
            if blocked_ids.contains(g.id.as_str()) {
                return false;
            }
            if let Some(exe) = &g.launch_path {
                if blocked_exes.contains(&exe.to_lowercase()) {
                    return false;
                }
            }
            if g.source != "manual" {
                if let Some(dir) = &g.install_dir {
                    let dir_l = dir.trim_end_matches(['\\', '/']).to_lowercase();
                    for bd in &blocked_dirs {
                        if dir_l == *bd || dir_l.starts_with(&format!("{bd}\\")) {
                            return false;
                        }
                    }
                }
            }
            true
        });
    }

    games
}

/// Comando IPC: el mismo escaneo que `collect_games`, pero ejecutado fuera
/// del hilo principal (el walk de discos + registro pueden tardar segundos;
/// en el hilo principal congelarían la UI y la bandeja).
#[tauri::command]
async fn list_games(app: tauri::AppHandle) -> Vec<Game> {
    tauri::async_runtime::spawn_blocking(move || collect_games(&app))
        .await
        .unwrap_or_default()
}

/// Flag de proceso de Windows: el hijo no abre ventana de consola (evita el
/// parpadeo de cmd.exe al usar `cmd /C start` para lanzar o abrir carpetas).
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Lanza un juego. Soporta Steam (steam://rungameid) y .exe directo.
#[tauri::command]
fn launch_game(app_id: Option<String>, name: String, launch_path: Option<String>, install_dir: Option<String>, args: Option<String>) -> Result<(), String> {
    // 1) Juego con .exe directo (registry o folder). `args` (solo "Otros") se
    //    tokeniza respetando comillas y se añade al command line del .exe.
    if let Some(exe) = &launch_path {
        let mut cmd = std::process::Command::new(exe);
        // current_dir: usar install_dir solo si existe; si quedó obsoleta
        // (juego movido de carpeta, exe cambiado vía override), caer a la
        // carpeta del .exe que se lanza. Evita ERROR_DIRECTORY_NOT_FOUND (267).
        let cwd: Option<std::path::PathBuf> = install_dir
            .as_ref()
            .filter(|d| std::path::Path::new(d.as_str()).is_dir())
            .map(std::path::PathBuf::from)
            .or_else(|| std::path::Path::new(exe).parent().map(std::path::PathBuf::from));
        if let Some(dir) = cwd {
            cmd.current_dir(dir);
        }
        if let Some(a) = &args {
            let tokens = split_args(a);
            if !tokens.is_empty() {
                cmd.args(tokens);
            }
        }
        cmd.spawn()
            .map_err(|e| format!("No se pudo lanzar \"{name}\": {e}"))?;
        return Ok(());
    }
    // 2) Juego de Steam (steam:// URI). CREATE_NO_WINDOW: sin parpadeo de consola.
    if let Some(id) = &app_id {
        let uri = format!("steam://rungameid/{id}");
        let mut cmd = std::process::Command::new("cmd");
        cmd.args(["/C", "start", "", &uri]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd.spawn()
            .map_err(|e| format!("No se pudo abrir Steam para \"{name}\": {e}"))?;
        return Ok(());
    }
    Err(format!("\"{name}\": sin método de lanzamiento configurado."))
}


// ---------------------------------------------------------------------------
// Ventana de detalles
// ---------------------------------------------------------------------------

/// Devuelve los detalles locales de un juego (ruta, tamaño, logros, tiempo).
/// Lee archivos locales (localconfig.vdf puede pesar varios MB): fuera del
/// hilo principal para no congelar la UI al abrir Detalles.
#[tauri::command]
async fn get_game_details(app_id: String) -> steam::GameDetails {
    tauri::async_runtime::spawn_blocking(move || steam::get_details(&app_id))
        .await
        .unwrap_or_default()
}

/// Abre el Explorador de Windows en la carpeta de instalación del juego.
#[tauri::command]
fn open_install_folder(path: String) -> Result<(), String> {
    use std::process::Command;
    // `cmd /C start "" <path>` abre Explorer en esa carpeta. CREATE_NO_WINDOW
    // evita el parpadeo de la consola de cmd.exe.
    let mut cmd = Command::new("cmd");
    cmd.args(["/C", "start", "", &path]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| format!("No se pudo abrir la carpeta: {e}"))
}

/// Cambia el nombre visible de un juego. Persiste en config.
#[tauri::command]
fn rename_game(app_id: String, new_name: String, app: tauri::AppHandle) -> Result<(), String> {
    let name = new_name.trim().to_string();
    if name.is_empty() {
        return Err("El nombre no puede estar vacío".into());
    }
    let mut cfg = load_config(&app);
    cfg.renames.insert(app_id, name);
    save_config(&app, &cfg);
    Ok(())
}

/// Cambia el ejecutable al que apunta un juego no-Steam ("Otros").
/// Persiste en config. Valida que el archivo exista para no dejar un enlace roto.
#[tauri::command]
fn set_launch_exe(id: String, exe_path: String, app: tauri::AppHandle) -> Result<(), String> {
    let path = exe_path.trim().to_string();
    if path.is_empty() {
        return Err("La ruta del ejecutable no puede estar vacía".into());
    }
    if !std::path::Path::new(&path).is_file() {
        return Err(format!("No existe ese archivo: {path}"));
    }
    let mut cfg = load_config(&app);
    cfg.launch_overrides.insert(id.clone(), path.clone());
    // Juegos manuales: sincronizar el .exe guardado para que install_dir
    // (carpeta padre del exe) no quede obsoleta al lanzar.
    if let Some(m) = cfg.manual_games.iter_mut().find(|g| g.id == id) {
        m.exe = path;
    }
    save_config(&app, &cfg);
    Ok(())
}

/// Abre el diálogo nativo de Windows (IFileDialog vía tauri-plugin-dialog) para
/// elegir el .exe de un juego. `initial_dir` (opcional) es la carpeta donde se
/// abre el diálogo — p. ej. la carpeta del .exe actual del juego, para que el
/// usuario parta de donde el juego está hoy. Devuelve la ruta elegida o None
/// si se cancela. Reemplaza al selector anterior por PowerShell: abre al
/// instante, sin consola intermedia ni demora de arranque.
#[tauri::command]
fn pick_exe(app: tauri::AppHandle, initial_dir: Option<String>) -> Result<Option<String>, String> {
    let builder = app
        .dialog()
        .file()
        .set_title("Elegir ejecutable")
        .add_filter("Ejecutables (*.exe)", &["exe"]);
    // Solo aplicar el directorio inicial si es una carpeta que existe.
    let builder = match initial_dir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(dir) if std::path::Path::new(dir).is_dir() => builder.set_directory(dir),
        _ => builder,
    };
    let file = builder.blocking_pick_file();
    Ok(file.and_then(|p| p.as_path().map(|s| s.to_string_lossy().to_string())))
}

/// Guarda los argumentos de lanzamiento de un juego "Otros" (game.id → args).
/// Vacío → elimina la clave (quedaría sin args). Solo afecta al spawn del .exe.
#[tauri::command]
fn set_launch_args(id: String, args: String, app: tauri::AppHandle) -> Result<(), String> {
    let mut cfg = load_config(&app);
    let a = args.trim().to_string();
    if a.is_empty() {
        cfg.launch_args.remove(&id);
    } else {
        cfg.launch_args.insert(id, a);
    }
    save_config(&app, &cfg);
    Ok(())
}

/// Devuelve el mapa game.id → argumentos de lanzamiento guardados (para
/// prellenar el campo del overlay Detalles). Simétrico con get_custom_covers.
#[tauri::command]
fn get_launch_args(app: tauri::AppHandle) -> HashMap<String, String> {
    load_config(&app).launch_args
}

/// Agrega un juego manualmente (botón “Agregar” del gadget). Valida nombre y
/// que el .exe exista. El id es determinístico por ruta de exe: re-agregar el
/// mismo ejecutable actualiza el nombre en vez de duplicar. Devuelve el `Game`
/// resultante para que el frontend lo use (id) sin volver a escanear.
#[tauri::command]
fn add_game(name: String, exe: String, app: tauri::AppHandle) -> Result<Game, String> {
    let name = name.trim().to_string();
    let path = exe.trim().to_string();
    if name.is_empty() {
        return Err("El nombre no puede estar vacío".into());
    }
    if !std::path::Path::new(&path).is_file() {
        return Err(format!("No existe ese archivo: {path}"));
    }
    let id = format!("manual-{:08x}", stable_hash(&path));
    let install_dir = std::path::Path::new(&path)
        .parent()
        .map(|p| p.to_string_lossy().to_string());

    let mut cfg = load_config(&app);
    if let Some(existing) = cfg.manual_games.iter_mut().find(|g| g.id == id) {
        existing.name = name.clone(); // mismo exe → solo actualizar el nombre.
    } else {
        cfg.manual_games.push(ManualGame {
            id: id.clone(),
            name: name.clone(),
            exe: path.clone(),
        });
    }
    // Re-agregar un .exe que el usuario sacó antes = intención explícita de
    // desbloquearlo: quitarlo de la blocklist para que la tarjeta aparezca.
    let path_lower = path.to_lowercase();
    cfg.blocked_games.retain(|b| {
        !b.exe
            .as_deref()
            .map(|e| e.to_lowercase() == path_lower)
            .unwrap_or(false)
    });
    save_config(&app, &cfg);
    Ok(Game {
        id,
        name,
        app_id: None,
        source: "manual".into(),
        launch_path: Some(path),
        install_dir,
    })
}

/// Quita un juego del launcher sumando su id a la lista negra persistente.
/// Captura metadatos (nombre, fuente, exe, carpeta, appid) para la ventana
/// "Juegos bloqueados" y la comprobación de instalación al re-habilitar.
#[tauri::command]
async fn remove_game(id: String, app: tauri::AppHandle) -> Result<(), String> {
    let id = id.trim().to_string();
    if id.is_empty() {
        return Err("Id de juego vacío".into());
    }
    let mut cfg = load_config(&app);
    if !cfg.blocked_games.iter().any(|b| b.id == id) {
        // El juego sigue en la lista actual: leer sus datos efectivos (con
        // renames y overrides aplicados) para guardarlo de forma completa.
        // El escaneo va fuera del hilo principal (puede tardar).
        let a = app.clone();
        let meta = tauri::async_runtime::spawn_blocking(move || collect_games(&a))
            .await
            .ok()
            .and_then(|games| games.into_iter().find(|g| g.id == id));
        let bg = match meta {
            Some(g) => BlockedGame {
                id: g.id,
                name: g.name,
                source: g.source,
                exe: g.launch_path,
                install_dir: g.install_dir,
                app_id: g.app_id,
            },
            None => BlockedGame {
                id,
                name: String::new(),
                source: "unknown".into(),
                exe: None,
                install_dir: None,
                app_id: None,
            },
        };
        cfg.blocked_games.push(bg);
        save_config(&app, &cfg);
    }
    Ok(())
}

/// Lista los juegos bloqueados (sacados del launcher) para la ventana dedicada.
#[tauri::command]
fn get_blocked_games(app: tauri::AppHandle) -> Vec<BlockedGame> {
    load_config(&app).blocked_games
}

/// Resultado de intentar re-habilitar un juego bloqueado.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UnblockResult {
    /// true si ya se quitó de la lista negra (re-habilitado / purgado).
    reenabled: bool,
    /// "installed" | "not_installed" | "unknown".
    installed: String,
}

/// ¿El juego bloqueado sigue instalado en su ruta original?
/// - Con `exe`: ¿existe el archivo?  - Con `app_id` (Steam): ¿sigue en la librería?
/// - Ni lo uno ni lo otro (entrada legado): "unknown" → se re-habilita directo.
fn blocked_install_state(bg: &BlockedGame) -> &'static str {
    if let Some(exe) = &bg.exe {
        return if std::path::Path::new(exe).exists() { "installed" } else { "not_installed" };
    }
    if let Some(app_id) = &bg.app_id {
        // Chequeo puntual (lee un único appmanifest), sin scan completo.
        return if steam::is_installed(app_id) { "installed" } else { "not_installed" };
    }
    "unknown"
}

/// Re-habilita un juego bloqueado. Si sigue instalado (o no es verificable) → lo
/// saca de la lista negra (reaparece en el carrusel) y `reenabled=true`. Si NO
/// está instalado → NO lo toca (`reenabled=false`); el frontend muestra el cartel
/// "ya no está instalado" y, al aceptarlo, llama a `discard_blocked(id)`.
#[tauri::command]
fn unblock_game(id: String, app: tauri::AppHandle) -> Result<UnblockResult, String> {
    let id = id.trim().to_string();
    if id.is_empty() {
        return Err("Id de juego vacío".into());
    }
    let mut cfg = load_config(&app);
    if !cfg.blocked_games.iter().any(|b| b.id == id) {
        return Err("El juego no está en la lista bloqueada".into());
    }
    let state = blocked_install_state(cfg.blocked_games.iter().find(|b| b.id == id).unwrap());
    if state != "not_installed" {
        cfg.blocked_games.retain(|b| b.id != id);
        save_config(&app, &cfg);
        let _ = app.emit("cardynox:games-changed", ());
        return Ok(UnblockResult { reenabled: true, installed: state.to_string() });
    }
    Ok(UnblockResult { reenabled: false, installed: "not_installed".to_string() })
}

/// Purga un juego de la lista negra sin comprobar nada (tras aceptar el cartel
/// "ya no está instalado"): ya no aparece más en "Juegos bloqueados".
#[tauri::command]
fn discard_blocked(id: String, app: tauri::AppHandle) -> Result<(), String> {
    let id = id.trim().to_string();
    if id.is_empty() {
        return Err("Id de juego vacío".into());
    }
    let mut cfg = load_config(&app);
    cfg.blocked_games.retain(|b| b.id != id);
    save_config(&app, &cfg);
    let _ = app.emit("cardynox:games-changed", ());
    Ok(())
}

/// Divide un string de argumentos en tokens respetando comillas dobles.
/// `-name "John Doe"` → ["-name", "John Doe"]. Sin dependencias externas;
/// suficiente para args de juego (Rust vuelve a escapar al spawn si hace falta).
fn split_args(s: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut started = false; // token en curso (incluye el caso de "" vacío)
    for c in s.chars() {
        match c {
            '"' => {
                started = true;
                in_quotes = !in_quotes;
            }
            ' ' | '\t' if !in_quotes => {
                if started {
                    tokens.push(std::mem::take(&mut cur));
                    started = false;
                }
            }
            ch => {
                cur.push(ch);
                started = true;
            }
        }
    }
    if started {
        tokens.push(cur);
    }
    tokens
}

// ---------------------------------------------------------------------------
// Config de gadget: opacidad, tamaño, renombres (persistida en app_config_dir)
// ---------------------------------------------------------------------------

/// Config de gadget guardada (opacidad + tamaño + renombres). El frontend
/// la consulta al iniciar para aplicar la opacidad (el tamaño se adapta solo por resize).
#[tauri::command]
fn get_gadget_config(app: tauri::AppHandle) -> GadgetConfig {
    load_config(&app)
}

// ---------------------------------------------------------------------------
// SteamGridDB — gestión de la API key (ventana de configuración desde bandeja)
// La lógica de red ya existe (resolve_covers / sgdb_cover_url, tier 3); acá solo
// se expone cómo ver/guardar/probar la key y cómo abrir la ventana que lo gestiona.
// ---------------------------------------------------------------------------

/// Key de SteamGridDB actual (para prellenar la ventana). `None` si está desactivada.
#[tauri::command]
fn get_sgdb_key(app: tauri::AppHandle) -> Option<String> {
    load_config(&app)
        .sgdb_key
        .clone()
        .filter(|k| !k.trim().is_empty())
}

/// Guarda (o quita, si llega vacía) la key de SteamGridDB. Persiste en config y
/// avisa al gadget para que reintente las portadas pendientes en vivo.
#[tauri::command]
fn set_sgdb_key(key: String, app: tauri::AppHandle) -> Result<(), String> {
    let k = key.trim().to_string();
    let mut cfg = load_config(&app);
    cfg.sgdb_key = if k.is_empty() { None } else { Some(k.clone()) };
    save_config(&app, &cfg);
    // El gadget escucha y re-dispara resolve_covers solo para lo que aún falta.
    let _ = app.emit("cardynox:sgdb-changed", ());
    Ok(())
}

/// Prueba la key contra la API reusando el endpoint autocomplete de SGDB.
/// 2xx = válida; 401/403 = inválida. Totalmente defensivo.
/// `lang` traduce los mensajes de resultado ("en" | "es"); None → español.
#[tauri::command]
async fn check_sgdb_key(key: String, lang: Option<String>) -> Result<String, String> {
    let k = key.trim().to_string();
    let en = lang.as_deref() == Some("en");
    if k.is_empty() {
        return Err(if en {
            "Paste an API key first".into()
        } else {
            "Pegá una API key primero".into()
        });
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("cardynox-launcher/0.1")
        .build()
        .map_err(|e| format!("{}: {e}", if en { "No HTTP client" } else { "Sin cliente HTTP" }))?;
    // Término común: solo evalúo el estado HTTP para validar la key.
    let resp = client
        .get("https://www.steamgriddb.com/api/v2/search/autocomplete/elden")
        .header("Authorization", format!("Bearer {k}"))
        .send()
        .await
        .map_err(|e| format!("{}: {e}", if en { "No connection to SteamGridDB" } else { "Sin conexión a SteamGridDB" }))?;
    match resp.status().as_u16() {
        200..=299 => Ok(if en {
            "Valid key: connection to SteamGridDB OK."
        } else {
            "Key válida: conexión con SteamGridDB OK."
        }.into()),
        401 | 403 => Err(if en {
            "SteamGridDB rejected the key. Check it in your profile."
        } else {
            "SteamGridDB rechazó la key. Revisala en tu perfil."
        }.into()),
        code => Err(if en {
            format!("Unexpected response from SteamGridDB (HTTP {code}).")
        } else {
            format!("Respuesta inesperada de SteamGridDB (HTTP {code}).")
        }),
    }
}

/// Abre una URL externa (http/https) en el navegador predeterminado del sistema.
/// Lo usa la ventana de configuración (enlaces a SteamGridDB). Cero deps: en
/// Windows, `explorer.exe "<url>"` delega la apertura al navegador por defecto.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let u = url.trim();
    if !u.starts_with("http://") && !u.starts_with("https://") {
        return Err("Solo se permiten enlaces http/https".into());
    }
    std::process::Command::new("explorer")
        .arg(u)
        .spawn()
        .map_err(|e| format!("No se pudo abrir el navegador: {e}"))?;
    Ok(())
}

/// Abre (o enfoca, si ya está abierta) la ventana de configuración de SGDB.
fn show_sgdb_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("sgdb") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        return Ok(());
    }
    let window = WebviewWindowBuilder::new(
        app,
        "sgdb",
        WebviewUrl::App("sgdb.html".into()),
    )
    .title("SteamGridDB · Cardynox")
    .center()
    .build()?;
    let _ = window.set_size(LogicalSize::new(540.0, 720.0));
    let _ = window.set_focus();
    Ok(())
}

/// Geometría (posición + tamaño) de la ventana "Juegos bloqueados": mismo
/// ancho y borde izquierdo que el gadget, abierta DIRECTAMENTE ARRIBA de él —
/// en la misma zona relativa donde aparece el panel de detalles— sin taparlo:
/// el borde inferior de la ventana queda 10px por arriba del borde superior
/// del gadget. Si no hay espacio suficiente arriba (gadget pegado al borde
/// superior del monitor) pasa a la parte de abajo. La altura queda
/// clamp-eada para que siempre quepa en el monitor.
fn blocked_window_geom(app: &tauri::AppHandle) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    const GAP: f64 = 10.0; // entre el gadget y la ventana (px lógicos)
    const MARGIN: f64 = 8.0; // distancia mínima al borde del monitor
    const FALLBACK: (f64, f64) = (620.0, 540.0);
    const MIN_H: f64 = 140.0;

    let Some(main) = app.get_webview_window("main") else {
        // Sin main (debería no pasar): al centro del monitor primario.
        if let Ok(Some(m)) = app.primary_monitor() {
            let s = m.scale_factor();
            let p = m.position();
            let sz = m.size();
            let cx = (p.x as f64 / s) + ((sz.width as f64 / s) - FALLBACK.0) / 2.0;
            let cy = (p.y as f64 / s) + ((sz.height as f64 / s) - FALLBACK.1) / 2.0;
            return (
                LogicalPosition::new(cx.max(MARGIN), cy.max(MARGIN)),
                LogicalSize::new(FALLBACK.0, FALLBACK.1),
            );
        }
        return (LogicalPosition::new(0.0, 0.0), LogicalSize::new(FALLBACK.0, FALLBACK.1));
    };

    // Escala + origen/tamaño del monitor donde está el gadget (en Windows
    // devuelven valor directo, no Result — ver notas de restore_position).
    let (scale, mon_x, mon_y, mon_w, mon_h) = match main.current_monitor() {
        Ok(Some(m)) => {
            let p = m.position();
            let s = m.size();
            (
                m.scale_factor(),
                p.x as f64 / m.scale_factor(),
                p.y as f64 / m.scale_factor(),
                s.width as f64 / m.scale_factor(),
                s.height as f64 / m.scale_factor(),
            )
        }
        _ => (1.0, 0.0, 0.0, 1920.0, 1080.0),
    };

    let (Ok(mpos), Ok(msize)) = (main.outer_position(), main.outer_size()) else {
        return (LogicalPosition::new(0.0, 0.0), LogicalSize::new(FALLBACK.0, FALLBACK.1));
    };

    // Gadget en px lógicos (outer: la ventana principal es frameless, así que
    // outer == área visible).
    let mx = mpos.x as f64 / scale;
    let my = mpos.y as f64 / scale;
    let mw = msize.width as f64 / scale;
    let mh = msize.height as f64 / scale;

    // Mismo ancho y borde izquierdo que el gadget.
    let w = if mw >= 320.0 { mw } else { FALLBACK.0 };
    let x = mx.clamp(mon_x + MARGIN, (mon_x + mon_w - MARGIN).max(mon_x + MARGIN));

    // Preferido: ARRIBA del gadget, sin taparlo.
    let space_above = my - (mon_y + MARGIN) - GAP;
    if space_above >= MIN_H {
        let h = FALLBACK.1.min(space_above);
        (LogicalPosition::new(x, my - GAP - h), LogicalSize::new(w, h))
    } else {
        // No cupo arriba → abajo del gadget, también dentro del monitor.
        let top = my + mh + GAP;
        let h = FALLBACK.1.min((mon_y + mon_h - MARGIN) - top).max(MIN_H);
        (LogicalPosition::new(x, top), LogicalSize::new(w, h))
    }
}

/// Abre (o re-ancla si ya está abierta) la ventana de juegos bloqueados.
/// Look NORMAL (con marco y opaca — el usuario lo prefirió sobre la variante
/// transparente), pero posicionada ARRIBA del gadget sin taparlo. Si el
/// gadget se mueve con la ventana ya abierta, se re-ancla en esa misma zona.
fn show_blocked_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("blocked") {
        // Si se movió el gadget con la ventana ya abierta, re-ancla.
        let (pos, size) = blocked_window_geom(app);
        let _ = w.set_size(size);
        let _ = w.set_position(pos);
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        return Ok(());
    }
    let (pos, size) = blocked_window_geom(app);
    let window = WebviewWindowBuilder::new(
        app,
        "blocked",
        WebviewUrl::App("blocked.html".into()),
    )
    .title(if load_config(app).lang == "en" { "Blocked games · Cardynox" } else { "Juegos bloqueados · Cardynox" })
    .resizable(true)
    .visible(false) // se posiciona antes del show para no parpadear en otro lugar
    .build()?;
    let _ = window.set_size(size);
    let _ = window.set_position(pos);
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

/// Abre (o enfoca) la popup de tamaño con slider.
fn show_size_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("size") {
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    let window = WebviewWindowBuilder::new(
        app,
        "size",
        WebviewUrl::App("size.html".into()),
    )
    .title("Tamaño · Cardynox")
    .always_on_top(true)
    .resizable(false)
    .skip_taskbar(true)
    .center()
    .build()?;
    let _ = window.set_size(LogicalSize::new(320.0, 100.0));
    let _ = window.set_focus();
    Ok(())
}

// ---------------------------------------------------------------------------
// Portadas personalizadas (imagen/GIF local) — persistidas en covers/
// ---------------------------------------------------------------------------

/// Guarda una portada personalizada para un juego.
/// `data_url` es un data URL base64 (ej: "data:image/png;base64,iVBOR...").
/// Devuelve la ruta absoluta donde se guardó el archivo.
#[tauri::command]
fn set_custom_cover(app_id: String, data_url: String, app: tauri::AppHandle) -> Result<String, String> {
    use base64::Engine;

    // Validar formato del data URL.
    let (mime_part, b64_payload) = data_url
        .split_once(',')
        .ok_or("Data URL inválido: falta la coma")?;
    if !mime_part.starts_with("data:") {
        return Err("El string no es un data URL".into());
    }

    // Extraer MIME type (lo que está entre "data:" y ";").
    let mime = mime_part
        .strip_prefix("data:")
        .and_then(|s| s.split(';').next())
        .unwrap_or("image/png");

    // Determinar extensión según el MIME.
    let ext = match mime {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => return Err(format!("Formato no soportado: {mime}")),
    };

    // Decodificar base64.
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64_payload)
        .map_err(|e| format!("Error decodificando base64: {e}"))?;

    // Crear directorio de portadas.
    let covers_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("No se pudo obtener app_config_dir: {e}"))?
        .join("covers");
    std::fs::create_dir_all(&covers_dir)
        .map_err(|e| format!("No se pudo crear carpeta covers: {e}"))?;

    let filename = format!("{app_id}.{ext}");
    let file_path = covers_dir.join(&filename);
    std::fs::write(&file_path, &bytes)
        .map_err(|e| format!("No se pudo escribir la portada: {e}"))?;

    // Persistir en config.
    let mut cfg = load_config(&app);
    cfg.covers.insert(app_id.clone(), filename.clone());
    save_config(&app, &cfg);

    Ok(file_path.to_string_lossy().to_string())
}

/// Devuelve el mapa appid → ruta absoluta de todas las portadas personalizadas guardadas.
#[tauri::command]
fn get_custom_covers(app: tauri::AppHandle) -> HashMap<String, String> {
    let cfg = load_config(&app);
    let covers_dir = match app.path().app_config_dir() {
        Ok(dir) => dir.join("covers"),
        Err(_) => return HashMap::new(),
    };
    cfg.covers
        .into_iter()
        .filter_map(|(appid, filename)| {
            let path = covers_dir.join(&filename);
            if path.exists() {
                Some((appid, path.to_string_lossy().to_string()))
            } else {
                None
            }
        })
        .collect()
}

/// Elimina la portada personalizada de un juego (borra archivo + config).
#[tauri::command]
fn remove_custom_cover(app_id: String, app: tauri::AppHandle) -> Result<(), String> {
    let cfg = load_config(&app);
    let Some(filename) = cfg.covers.get(&app_id) else {
        return Err("No hay portada personalizada para ese juego".into());
    };
    let covers_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Error: {e}"))?
        .join("covers");
    let file_path = covers_dir.join(filename);
    if file_path.exists() {
        std::fs::remove_file(&file_path)
            .map_err(|e| format!("No se pudo borrar el archivo: {e}"))?;
    }
    let mut cfg2 = load_config(&app);
    cfg2.covers.remove(&app_id);
    save_config(&app, &cfg2);
    Ok(())
}

// ---------------------------------------------------------------------------
// Posición de portada en Detalles (paneo) — persistida en config como 0..1
// ---------------------------------------------------------------------------

/// Todas las posiciones guardadas. Simétrico con get_custom_covers.
#[tauri::command]
fn get_cover_pans(app: tauri::AppHandle) -> HashMap<String, CoverPan> {
    load_config(&app).cover_pans
}

/// Guarda la posición de paneo de un juego. Llegan normalizados (0..1) pero se
/// acotan (clamp) y se rechaza NaN para que la JSON nunca se corrompa por valores
/// raros venidos del JS.
#[tauri::command]
fn save_cover_pan(app_id: String, x: f64, y: f64, app: tauri::AppHandle) -> Result<(), String> {
    if !x.is_finite() || !y.is_finite() {
        return Err("Offset inválido".into());
    }
    let pan = CoverPan { x: x.clamp(0.0, 1.0), y: y.clamp(0.0, 1.0) };
    let mut cfg = load_config(&app);
    cfg.cover_pans.insert(app_id, pan);
    save_config(&app, &cfg);
    Ok(())
}

/// Borra la posición guardada (ej: al cambiar/quitar portada → la imagen
/// nueva arranca centrada). Sin error si no existe.
#[tauri::command]
fn clear_cover_pan(app_id: String, app: tauri::AppHandle) -> Result<(), String> {
    let mut cfg = load_config(&app);
    if cfg.cover_pans.remove(&app_id).is_some() {
        save_config(&app, &cfg);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Config de gadget: opacidad y tamaño (persistida en app_config_dir)
// ---------------------------------------------------------------------------

const OPACITY_STEPS: [u8; 5] = [20, 40, 60, 80, 100];
/// Tamaño base (0% del slider): píxeles lógicos mínimos.
const SIZE_BASE_W: f64 = 470.0;
const SIZE_BASE_H: f64 = 280.0;

/// Calcula el tamaño del gadget según porcentaje (0..=1) y dimensiones de pantalla.
/// 0% = base (Mini), 100% = mitad de la pantalla.
fn compute_size(pct: f64, screen_w: f64, screen_h: f64) -> (f64, f64) {
    let pct = pct.clamp(0.0, 1.0);
    let max_w = screen_w / 2.0;
    let max_h = screen_h / 2.0;
    let w = SIZE_BASE_W + (max_w - SIZE_BASE_W) * pct;
    let h = SIZE_BASE_H + (max_h - SIZE_BASE_H) * pct;
    (w, h)
}

/// Tamaño lógico intencionado del gadget según el monitor actual + `pct`, sin aplicarlo.
/// None si no se pudo determinar el monitor o la escala es inválida.
fn intended_logical_size(window: &WebviewWindow, pct: f64) -> Option<(f64, f64)> {
    let (Ok(Some(monitor)), Ok(scale)) = (window.current_monitor(), window.scale_factor()) else {
        return None;
    };
    if !(scale > 0.0) {
        return None;
    }
    let sw = monitor.size().width as f64 / scale;
    let sh = monitor.size().height as f64 / scale;
    Some(compute_size(pct, sw, sh))
}

/// Aplica el tamaño lógico intencionado (monitor actual + `pct`) a la ventana.
fn apply_intended_size(window: &WebviewWindow, pct: f64) {
    if let Some((w, h)) = intended_logical_size(window, pct) {
        let _ = window.set_size(LogicalSize::new(w, h));
    }
}

/// Log mínimo de auto-corrección de tamaño. Solo se escribe cuando el gadget se
/// corrige solo tras un cambio externo (cambio de Hz 60→120 que Windows trata como
/// "otro monitor"). Archivo: size.log en app_config_dir. Nunca falla.
fn log_size_correction(app: &tauri::AppHandle, now_ms: u64, cw: f64, ch: f64, w: f64, h: f64, scale: f64) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let path = dir.join("size.log");
    // Cap del log: si supera 32KB arranca de nuevo (solo es histórico de debug).
    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() > 32 * 1024 {
            let _ = std::fs::remove_file(&path);
        }
    }
    let line = format!(
        "epoch_ms={} | auto-fix {:.0}x{:.0} -> {:.0}x{:.0} (scale {:.2})\n",
        now_ms, cw, ch, w, h, scale
    );
    let _ = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .and_then(|mut f| std::io::Write::write_all(&mut f, line.as_bytes()));
}

/// Colores de acento del gadget (índice 0 = violeta, el default). El frontend
/// lleva la triple RGB de cada uno; Rust solo persiste el nombre.
const ACCENT_NAMES: [&str; 10] = [
    "violeta", "rojo", "verde", "azul", "blanco",
    "gris", "naranja", "amarillo", "cian", "rosa",
];

/// Elementos de UI ocultables desde la bandeja (submenú "Ocultar UI").
/// El índice coincide con HIDEABLE en ui/app.js (mismo orden). Checked = oculto.
const HIDDEN_UI_NAMES: [&str; 5] = [
    "Icono de arrastrar ventana",
    "Filtro",
    "Botones inferiores",
    "Conteo de juegos",
    "Botones de navegación",
];

/// Idiomas soportados por la UI (submenú "Idioma" de la bandeja).
const LANGS: [&str; 2] = ["es", "en"];



/// Nombres de acento en inglés (índice = ACCENT_NAMES). Solo display: el
/// nombre canónico persistido (config/evento) sigue siendo el español.
const ACCENT_NAMES_EN: [&str; 10] = [
    "Violet", "Red", "Green", "Blue", "White",
    "Gray", "Orange", "Yellow", "Cyan", "Pink",
];

/// Nombres de elementos ocultables en inglés (índice = HIDDEN_UI_NAMES).
const HIDDEN_UI_NAMES_EN: [&str; 5] = [
    "Window drag icon",
    "Filter",
    "Bottom buttons",
    "Game count",
    "Navigation buttons",
];

/// Posición custom de la portada en el overlay Detalles (paneo por arrastre):
/// clave del juego → offset NORMALIZADO (0..1) de la ventana visible dentro del
/// overflow total. Normalizada (no en px) para que siga teniendo sentido si el
/// usuario cambia el tamaño del gadget o el ratio de la imagen cambia.
#[derive(Serialize, Deserialize, Clone, Copy)]
struct CoverPan {
    x: f64,
    y: f64,
}

#[derive(Serialize, Deserialize, Clone)]
struct GadgetConfig {
    /// Opacidad total del gadget en porcentaje (uno de OPACITY_STEPS).
    opacity: u8,
    /// Porcentaje de tamaño (0.0..=1.0). 0 = Mini, 1.0 = mitad de pantalla.
    /// Los configs viejos usaban un campo legacy `size: u8`; ya se descontinua
    /// (serde lo ignora al cargar). Mantenerlo como migración rompía el 0%.
    #[serde(default)]
    size_pct: f64,
    /// Posición guardada del gadget (píxeles lógicos). None = centrar al arrancar.
    /// Legacy: se usa si monitor_positions no tiene entrada para el monitor actual.
    #[serde(default)]
    pos_x: Option<f64>,
    #[serde(default)]
    pos_y: Option<f64>,
    /// Posiciones por monitor: clave = identidad estable del monitor, valor
    /// = (pos_x, pos_y) del gadget en PÍXELES FÍSICOS. Guardar en físicos
    /// evita la ambigüedad de escala al cruzar monitores con distinto DPI
    /// (el bug "se va mas a la izquierda" al pasar de 2K a 4K).
    #[serde(default)]
    monitor_positions: HashMap<String, (f64, f64)>,
    /// Clave del último monitor donde el gadget fue usado/posicionado. Al
    /// arrancar, si la ventana se creó en otro monitor (el primario) y este
    /// monitor tiene posición guardada, se mueve allí.
    #[serde(default)]
    last_monitor: Option<String>,
    /// Nombre del color de acento del gadget (uno de ACCENT_NAMES; default
    /// violeta). Configs viejas sin el campo deserializan a "" y load_config
    /// lo sanitiza al default.
    #[serde(default)]
    accent: String,
    /// Mapa app_id → nombre visible personalizado.
    #[serde(default)]
    renames: HashMap<String, String>,
    /// Portadas personalizadas: app_id → filename en covers/.
    #[serde(default)]
    covers: HashMap<String, String>,
    /// Directorios raíz a escanear para juegos no-Steam (folder scan).
    /// Ej: ["D:\\Games", "E:\\Juegos"] — se buscan subcarpetas con .exe.
    #[serde(default)]
    scan_roots: Vec<String>,
    /// Portadas auto-resueltas para juegos no-Steam: game.id → cover.
    /// Caché offline; el 2º arranque no toca red. Backward compatible.
    #[serde(default)]
    auto_covers: HashMap<String, AutoCover>,
    /// Key de SteamGridDB (opcional). Vacía/None = tier SGDB desactivado.
    #[serde(default)]
    sgdb_key: Option<String>,
    /// Ejecutables personalizados para juegos no-Steam: game.id → ruta del .exe.
    /// Permite cambiar a qué .exe apunta un juego "Otros" (persistido).
    #[serde(default)]
    launch_overrides: HashMap<String, String>,
    /// Argumentos de lanzamiento para juegos no-Steam "Otros": game.id → string.
    /// Se pasan al .exe al ejecutarlo (persistido). Backward compatible.
    #[serde(default)]
    launch_args: HashMap<String, String>,
    /// Juegos que el usuario sacó del launcher (con metadatos). El escáner los
    /// descarta por id en cada arranque; NO toca lo instalado. Tolerante al
    /// esquema legado (ids en texto) vía deserialize_with.
    #[serde(default, deserialize_with = "deserialize_blocked_games")]
    blocked_games: Vec<BlockedGame>,
    /// Juegos agregados manualmente desde el botón “Agregar” del gadget.
    /// Cada uno es `{ id, name, exe }`; persiste entre sesiones.
    #[serde(default)]
    manual_games: Vec<ManualGame>,
    /// Posición de portada en Detalles (paneo): clave del juego → offset 0..1.
    #[serde(default)]
    cover_pans: HashMap<String, CoverPan>,
    /// Elementos de UI ocultos desde la bandeja: índice dentro de
    /// HIDDEN_UI_NAMES → true si está oculto. Configs viejas sin el campo
    /// deserializan a vec vacío; load_config lo normaliza.
    #[serde(default)]
    hidden_ui: Vec<bool>,
    /// Idioma de la UI ("es" | "en"). Configs viejas sin el campo
    /// deserializan a "" y load_config lo sanitiza al default (español).
    #[serde(default)]
    lang: String,
    /// Animación automática de portadas (toggle "Animar Portadas" en bandeja):
    /// las tarjetas avanzan solas de derecha a izquierda. Default: off.
    #[serde(default)]
    auto_animate: bool,
}

impl Default for GadgetConfig {
    fn default() -> Self {
        Self {
            opacity: 100,
            // Por defecto (primera instalación): 75% de tamaño, centrado en pantalla.
            size_pct: 0.75,
            pos_x: None,
            pos_y: None,
            monitor_positions: HashMap::new(),
            last_monitor: None,
            accent: ACCENT_NAMES[0].to_string(),
            renames: HashMap::new(),
            covers: HashMap::new(),
            scan_roots: vec![],
            auto_covers: HashMap::new(),
            sgdb_key: None,
            launch_overrides: HashMap::new(),
            launch_args: HashMap::new(),
            blocked_games: vec![],
            manual_games: vec![],
            cover_pans: HashMap::new(),
            hidden_ui: vec![false; HIDDEN_UI_NAMES.len()],
            lang: LANGS[0].to_string(),
            auto_animate: false,
        }
    }
}


/// Normaliza un nombre para comparación flexible:
/// lowercase, sin puntuación, espacios colapsados.
fn normalize_name(name: &str) -> String {
    name.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == ' ')
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn config_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("cardynox.json"))
}

fn load_config(app: &tauri::AppHandle) -> GadgetConfig {
    let mut cfg = config_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<GadgetConfig>(&s).ok())
        .unwrap_or_default();
    // Sanitiza por si el archivo está corrupto o fue editado a mano.
    if !OPACITY_STEPS.contains(&cfg.opacity) {
        cfg.opacity = 100;
    }
    // Clamp final. El 0% explícito del usuario se respeta: la migración legacy
    // `size` (condición `size_pct == 0`) era ambigua y re-convertía el Mini a un
    // tamaño grande, así que quedó descontinuada.
    cfg.size_pct = cfg.size_pct.clamp(0.0, 1.0);
    // Configs viejas (sin el campo) deserializan accent como "" → default.
    if !ACCENT_NAMES.contains(&cfg.accent.as_str()) {
        cfg.accent = ACCENT_NAMES[0].to_string();
    }
    // Configs viejas (sin el campo) traen hidden_ui vacío; normaliza a
    // exactamente 4 entradas (resize también trunca si sobraran).
    cfg.hidden_ui.resize(HIDDEN_UI_NAMES.len(), false);
    // Configs viejas (sin el campo) deserializan lang como "" → default.
    if !LANGS.contains(&cfg.lang.as_str()) {
        cfg.lang = LANGS[0].to_string();
    }
    cfg
}

fn save_config(app: &tauri::AppHandle, cfg: &GadgetConfig) {
    let Some(p) = config_path(app) else {
        return;
    };
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    match serde_json::to_string(cfg) {
        Ok(json) => {
            if let Err(e) = std::fs::write(&p, json) {
                eprintln!("[cardynox] No se pudo guardar la config: {e}");
            }
        }
        Err(e) => eprintln!("[cardynox] No se pudo serializar la config: {e}"),
    }
}

// ---------------------------------------------------------------------------
// Portadas automáticas para juegos no-Steam (auto-covers)
// ---------------------------------------------------------------------------

/// Cover resuelto para un juego no-Steam. Tag interno `kind` → el frontend
// ve `{ kind: "steam", appId }` o `{ kind: "url", url }`.
#[derive(Serialize, Deserialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum AutoCover {
    /// Resuelto a un AppId de Steam → el frontend usa el CDN con fallback
    /// vertical→horizontal (reutiliza artUrl).
    Steam { app_id: String },
    /// URL de imagen directa (SGDB u otra fuente) → se carga tal cual.
    Url { url: String },
}

/// Solicitud de portada. `app_id` opcional: si el juego YA es de Steam pero su
/// CDN falló, permite resolver la carátula vía SGDB por appid (más fiable que
/// buscar por nombre). Los juegos no-Steam lo dejan vacío.
#[derive(Deserialize, Clone)]
struct CoverRequest {
    id: String,
    name: String,
    #[serde(default)]
    app_id: Option<String>,
}

/// Coincidencia "suficiente" entre la consulta y un candidato: match exacto
/// normalizado o al menos un token (len≥3) compartido. Evita portadas erróneas
/// sin rechazar variaciones de nombre legítimas.
fn cover_name_ok(query: &str, candidate: &str) -> bool {
    let q = normalize_name(query);
    let c = normalize_name(candidate);
    if q.is_empty() || c.is_empty() {
        return false;
    }
    if q == c {
        return true;
    }
    let qt: Vec<&str> = q.split_whitespace().collect();
    let ct: Vec<&str> = c.split_whitespace().collect();
    qt.iter().any(|a| a.len() >= 3 && ct.contains(a))
}

/// Percent-encode mínimo para un segmento de URL (SGDB). Defensivo.
fn pct_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Tier 2 — store search de Steam (endpoint público, SIN key). Devuelve el
/// AppId si hay una coincidencia confiable.
async fn store_search_appid(client: &reqwest::Client, name: &str) -> Option<String> {
    let resp = client
        .get("https://store.steampowered.com/api/storesearch/")
        .query(&[("term", name), ("f", "apps")])
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    #[derive(Deserialize)]
    struct SSItem {
        id: String,
        name: String,
    }
    #[derive(Deserialize)]
    struct SSResp {
        total: u32,
        items: Vec<SSItem>,
    }
    let body: SSResp = resp.json().await.ok()?;
    if body.total == 0 || body.items.is_empty() {
        return None;
    }
    // Prefiero match exacto normalizado; si no, el top del ranking que pase la prueba.
    if let Some(it) = body
        .items
        .iter()
        .find(|i| normalize_name(&i.name) == normalize_name(name))
    {
        return Some(it.id.clone());
    }
    let top = &body.items[0];
    if cover_name_ok(name, &top.name) {
        Some(top.id.clone())
    } else {
        None
    }
}

/// Un grid del endpoint `grids/*` de SGDB (cada uno trae `url` directo).
#[derive(Deserialize)]
struct SgdbGrid {
    #[serde(default)]
    style: String,
    #[serde(default)]
    nsfw: bool,
    #[serde(default)]
    humor: bool,
    url: String,
}

/// Respuesta del endpoint `grids/*` de SGDB.
#[derive(Deserialize)]
struct SgdbGridsResp {
    #[serde(default)]
    success: bool,
    #[serde(default)]
    data: Vec<SgdbGrid>,
}

/// Pide una lista de grids y devuelve la mejor carátula: estilo "material"
/// (estándar) preferido; NSFW/humor siempre descartados.
async fn get_grid_url(client: &reqwest::Client, grids_url: &str, key: &str) -> Option<String> {
    let resp = client
        .get(grids_url)
        .header("Authorization", format!("Bearer {key}"))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let grids: SgdbGridsResp = resp.json().await.ok()?;
    if !grids.success {
        return None;
    }
    grids
        .data
        .iter()
        .find(|g| g.style == "material" && !g.nsfw && !g.humor)
        .or_else(|| grids.data.iter().find(|g| !g.nsfw && !g.humor))
        .map(|g| g.url.clone())
        .filter(|u| !u.is_empty())
}

/// Tier 3 — SteamGridDB (opcional, requiere key). Devuelve la URL de una
/// portada vertical. Totalmente defensivo: cualquier fallo → None.
async fn sgdb_cover_url(client: &reqwest::Client, key: &str, name: &str) -> Option<String> {
    // 1) Autocomplete → game_id.
    let search_url = format!(
        "https://www.steamgriddb.com/api/v2/search/autocomplete/{}",
        pct_encode(name)
    );
    let resp = client
        .get(&search_url)
        .header("Authorization", format!("Bearer {key}"))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    #[derive(Deserialize)]
    struct SgdbGame {
        id: u64,
        name: String,
    }
    // SGDB v2 devuelve {"success":bool,"data":[...]}, no un array directo.
    #[derive(Deserialize)]
    struct SgdbListResp {
        #[serde(default)]
        success: bool,
        #[serde(default)]
        data: Vec<SgdbGame>,
    }
    let list: SgdbListResp = resp.json().await.ok()?;
    if !list.success || list.data.is_empty() {
        return None;
    }
    let game_id = if let Some(g) = list
        .data
        .iter()
        .find(|g| normalize_name(&g.name) == normalize_name(name))
    {
        g.id
    } else if let Some(g) = list.data.iter().find(|g| cover_name_ok(name, &g.name)) {
        g.id
    } else {
        return None;
    };

    // 2) Grids verticales 600x900.
    let grids_url = format!(
        "https://www.steamgriddb.com/api/v2/grids/game/{game_id}?dimensions=600x900"
    );
    let resp = client
        .get(&grids_url)
        .header("Authorization", format!("Bearer {key}"))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    get_grid_url(client, &grids_url, key).await
}

/// Tier 3b — SteamGridDB por AppId de Steam conocido (`grids/steam/{appid}`).
/// Se usa cuando un juego SÍ es de Steam pero su CDN vertical/horizontal falló
/// (p. ej. Metal Gear): el appid ya lo tenemos, así que es más fiable que buscar
/// por nombre. Mismo shape de respuesta que `grids/game/{game_id}`.
async fn sgdb_cover_by_steam_appid(
    client: &reqwest::Client,
    key: &str,
    app_id: &str,
) -> Option<String> {
    let grids_url = format!(
        "https://www.steamgriddb.com/api/v2/grids/steam/{app_id}?dimensions=600x900"
    );
    get_grid_url(client, &grids_url, key).await
}

/// Requests HTTP en simultáneo al resolver portadas (limita el impacto hacia
/// los servicios de terceros sin serializar el arranque en frío).
const COVER_CONCURRENCY: usize = 5;

/// Estrategia por tiers de UN juego:
///   - Steam con AppId conocido (su CDN falló): SGDB por appid (lo más fiable).
///     Sin key SGDB no hay vía útil: storesearch re-resolvería el mismo appid
///     cuyo arte ya falló, así que no se reintenta.
///   - No-Steam: store search de Steam (público, sin key) → AppId → CDN.
///   - Fallback final: SGDB opcional por nombre.
/// Devuelve None si nada funcionó (la caché queda como estaba).
async fn resolve_one_cover(
    client: &reqwest::Client,
    sgdb_key: Option<&str>,
    req: &CoverRequest,
) -> Option<AutoCover> {
    if let Some(aid) = req.app_id.as_deref() {
        let key = sgdb_key?;
        let url = sgdb_cover_by_steam_appid(client, key, aid).await?;
        return Some(AutoCover::Url { url });
    }
    if let Some(app_id) = store_search_appid(client, &req.name).await {
        return Some(AutoCover::Steam { app_id });
    }
    let key = sgdb_key?;
    let url = sgdb_cover_url(client, key, &req.name).await?;
    Some(AutoCover::Url { url })
}

/// Resuelve portadas para juegos no-Steam. Estrategia liviana por tiers:
///   1) Caché local (config.auto_covers) → sin red.
///   2) Store search de Steam (público, sin key) → AppId → CDN.
///   3) SteamGridDB (opcional, solo si hay sgdb_key) → URL directa.
/// Devuelve un mapa game.id → cover para todos los resueltos (caché + nuevos).
#[tauri::command]
async fn resolve_covers(
    app: tauri::AppHandle,
    requests: Vec<CoverRequest>,
    force_ids: Option<Vec<String>>,
) -> HashMap<String, AutoCover> {
    let mut cfg = load_config(&app);
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("cardynox-launcher/0.1")
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[cardynox] resolve_covers: sin cliente HTTP ({e}); solo caché.");
            return cfg.auto_covers.clone();
        }
    };

    let sgdb_key = cfg.sgdb_key.clone().filter(|k| !k.trim().is_empty());
    // Ids a re-resolver forzadamente (p. ej. tras un rename: el nombre cambió,
    // la caché vieja quedó obsoleta y hay que buscar con el nombre nuevo).
    let force: std::collections::HashSet<String> = force_ids.unwrap_or_default().into_iter().collect();
    let mut resolved_count = 0;
    let mut cache_dirty = false;

    // (1) Pendientes: los ya resueltos (y no forzados) no tocan la red. Con
    //     `force` se descarta la entrada vieja de caché y se re-resuelve con
    //     el nombre nuevo.
    let mut pending: Vec<CoverRequest> = Vec::new();
    for req in &requests {
        if force.contains(&req.id) {
            cache_dirty = cfg.auto_covers.remove(&req.id).is_some();
        } else if cfg.auto_covers.contains_key(&req.id) {
            continue;
        }
        pending.push(req.clone());
    }

    // (2) Resolver en paralelo por chunks: cada request hace hasta 3 llamadas
    //     HTTP y en el primer arranque son decenas — secuencialmente tardaría
    //     el triple. COVER_CONCURRENCY limita el impacto hacia los servicios.
    for chunk in pending.chunks(COVER_CONCURRENCY) {
        let mut handles = Vec::with_capacity(chunk.len());
        for req in chunk {
            let client = client.clone();
            let key = sgdb_key.clone();
            let req = req.clone();
            handles.push(tauri::async_runtime::spawn(async move {
                let cover = resolve_one_cover(&client, key.as_deref(), &req).await;
                (req.id, cover)
            }));
        }
        for h in handles {
            if let Ok((id, Some(cover))) = h.await {
                cfg.auto_covers.insert(id, cover);
                resolved_count += 1;
            }
        }
    }

    // Persistir: nuevas resoluciones o caché invalidada por un force (si la
    // re-búsqueda no encontró nada, la entrada vieja debe seguir borrada).
    if resolved_count > 0 || cache_dirty {
        save_config(&app, &cfg);
    }

    // Mapa completo para los ids solicitados (caché + nuevos).
    let mut out = HashMap::new();
    for req in &requests {
        if let Some(c) = cfg.auto_covers.get(&req.id) {
            out.insert(req.id.clone(), c.clone());
        }
    }
    out
}

/// Referencias a los ítems de la bandeja para actualizar checkmarks y
/// re-etiquetar el menú en vivo al cambiar el idioma.
struct MenuState {
    toggle_vis: MenuItem<Wry>,
    autostart: CheckMenuItem<Wry>,
    size_item: MenuItem<Wry>,
    opacity: Vec<CheckMenuItem<Wry>>,
    accent: Vec<CheckMenuItem<Wry>>,
    hidden_ui: Vec<CheckMenuItem<Wry>>,
    // Submenús (para relabel): Opacidad / Color / Ocultar UI / Idioma.
    op_submenu: Submenu<Wry>,
    accent_submenu: Submenu<Wry>,
    hidden_submenu: Submenu<Wry>,
    lang_submenu: Submenu<Wry>,
    // Items de idioma ("Español" / "English", cada uno en su propio idioma).
    lang_items: Vec<CheckMenuItem<Wry>>,
    sgdb: MenuItem<Wry>,
    blocked: MenuItem<Wry>,
    refresh: MenuItem<Wry>,
    animate: CheckMenuItem<Wry>,
    quit: MenuItem<Wry>,
}

// ---------------------------------------------------------------------------
// Aplicación de opciones (desde el menú de la bandeja)
// ---------------------------------------------------------------------------

fn apply_opacity(app: &tauri::AppHandle, state: &MenuState, idx: usize) {
    let mut cfg = load_config(app);
    cfg.opacity = OPACITY_STEPS[idx];
    save_config(app, &cfg);
    // El frontend escucha este evento y aplica la opacidad al body.
    let _ = app.emit("cardynox:set-opacity", cfg.opacity);
    for (i, item) in state.opacity.iter().enumerate() {
        let _ = item.set_checked(i == idx);
    }
}

/// Comando Tauri: el popup de tamaño lo invoca con pct en 0.0..=1.0.
/// Resize in-place (sin re-centrar) + persiste la config.
#[tauri::command]
fn set_size_pct(pct: f64, app: tauri::AppHandle) -> Result<(), String> {
    let pct = pct.clamp(0.0, 1.0);
    let mut cfg = load_config(&app);
    cfg.size_pct = pct;
    save_config(&app, &cfg);
    if let Some(window) = app.get_webview_window("main") {
        if let (Ok(Some(monitor)), Ok(scale)) = (window.current_monitor(), window.scale_factor()) {
            if scale > 0.0 {
                let sw = monitor.size().width as f64 / scale;
                let sh = monitor.size().height as f64 / scale;
                let (w, h) = compute_size(pct, sw, sh);
                let _ = window.set_size(LogicalSize::new(w, h));
            }
        }
    }
    Ok(())
}

/// Identidad estable del monitor: posición física + resolución. Se usa como
/// clave en `monitor_positions`. Las coordenadas son FÍSICAS a propósito:
/// las lógicas dependen de la escala del monitor en el que se leen y
/// causaban el bug de posición al cruzar monitores con distinto DPI.
fn monitor_key_of(m: &tauri::Monitor) -> String {
    let p = m.position();
    let s = m.size();
    format!("{},{},{}x{}", p.x, p.y, s.width, s.height)
}

/// Clave del monitor donde está actualmente la ventana (None si no se puede
/// determinar).
fn current_monitor_key(window: &WebviewWindow) -> Option<String> {
    window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| monitor_key_of(&m))
}

/// Guarda la posición actual de la ventana en config, en PÍXELES FÍSICOS,
/// etiquetada con el monitor donde está y marcándola como último monitor
/// usado. Físicos y no lógicos: un valor lógico depende de la escala del
/// monitor en que se guardó, y al restaurarlo en otro monitor (2K ↔ 4K con
/// distinto DPI) el gadget terminaba desplazado ("más a la izquierda").
fn save_window_position(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(pos) = window.outer_position() {
            let mut cfg = load_config(app);
            let px = pos.x as f64;
            let py = pos.y as f64;
            // Campo legacy (compat con versiones anteriores).
            cfg.pos_x = Some(px);
            cfg.pos_y = Some(py);
            if let Some(key) = current_monitor_key(&window) {
                cfg.monitor_positions.insert(key.clone(), (px, py));
                cfg.last_monitor = Some(key);
            }
            save_config(app, &cfg);
        }
    }
}

/// Verifica si una posición (en píxeles FÍSICOS) está dentro de algún monitor
/// (al menos 100px visibles).
fn is_position_valid(window: &WebviewWindow, px: f64, py: f64) -> bool {
    let monitors = window.available_monitors().unwrap_or_default();
    monitors.iter().any(|m| {
        let mpos = m.position();
        let mx = mpos.x as f64;
        let my = mpos.y as f64;
        let mw = m.size().width as f64;
        let mh = m.size().height as f64;
        px < mx + mw - 100.0 && px + 100.0 > mx && py < my + mh - 100.0 && py + 100.0 > my
    })
}

/// Al arrancar: devuelve el gadget a la posición guardada en píxeles físicos.
/// Orden: (1) monitor último usado —aunque la ventana se haya creado en el
/// primario—, (2) monitor actual, (3) legacy, (4) centrar en el monitor
/// ACTUAL (no necesariamente el primario).
fn restore_position(window: &WebviewWindow) {
    let app = window.app_handle();
    let cfg = load_config(app);
    let cur_key = current_monitor_key(window);
    let monitors = window.available_monitors().unwrap_or_default();

    // 1) Posición del último monitor usado → moverse allí, SOLO si ese
    //    monitor sigue conectado. Si no, su posición podría ser "válida" en
    //    el monitor actual (ej: coordenadas del 2K caen dentro del 4K) y el
    //    gadget quedaría desplazado en el monitor equivocado.
    if let Some(lk) = cfg.last_monitor.as_deref() {
        let connected = monitors.iter().any(|m| monitor_key_of(m) == lk);
        if connected {
            if let Some(&(px, py)) = cfg.monitor_positions.get(lk) {
                if is_position_valid(window, px, py) {
                    let _ = window.set_position(PhysicalPosition::new(px as i32, py as i32));
                    return;
                }
            }
        }
    }

    // 2) Posición guardada para el monitor actual.
    if let Some(key) = cur_key.as_deref() {
        if let Some(&(px, py)) = cfg.monitor_positions.get(key) {
            if is_position_valid(window, px, py) {
                let _ = window.set_position(PhysicalPosition::new(px as i32, py as i32));
                return;
            }
        }
    }

    // 3) Fallback legacy (configs viejos guardaban lógicos; se interpretan
    //    como físicos: aproximado, pero mejor que nada).
    if let (Some(px), Some(py)) = (cfg.pos_x, cfg.pos_y) {
        if is_position_valid(window, px, py) {
            let _ = window.set_position(PhysicalPosition::new(px as i32, py as i32));
            return;
        }
    }

    // 4) Fallback final: centrar en el monitor actual.
    if let Ok(Some(monitor)) = window.current_monitor() {
        let p = monitor.position();
        let s = monitor.size();
        let size = window.outer_size().unwrap_or_default();
        let x = p.x as f64 + (s.width as f64 - size.width as f64) / 2.0;
        let y = p.y as f64 + (s.height as f64 - size.height as f64) / 2.0;
        let _ = window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
    }
}

/// Restaura la posición guardada para un monitor concreto (su clave). Si la
/// aplica, además lo marca como último monitor usado. Devuelve `true` si
/// colocó la ventana en una posición guardada. Se usa cuando la ventana
/// cambia de monitor en caliente (p. ej. DisplaySwitch /external ↔ /internal):
/// Windows la deposite en una posición arbitraria y hay que devolverla a la
/// que el usuario dejó en el monitor destino, en vez de guardar esa posición.
fn restore_position_for_key(
    app: &tauri::AppHandle,
    window: &WebviewWindow,
    key: Option<&str>,
) -> bool {
    let Some(key) = key else { return false };
    let mut cfg = load_config(app);
    if let Some(&(px, py)) = cfg.monitor_positions.get(key) {
        if is_position_valid(window, px, py) {
            let _ = window.set_position(PhysicalPosition::new(px as i32, py as i32));
            cfg.last_monitor = Some(key.to_string());
            save_config(app, &cfg);
            return true;
        }
    }
    false
}

/// Centra la ventana en el monitor en el que está actualmente (físico).
fn center_on_current_monitor(window: &WebviewWindow) {
    if let Ok(Some(monitor)) = window.current_monitor() {
        let p = monitor.position();
        let s = monitor.size();
        let size = window.outer_size().unwrap_or_default();
        let x = p.x as f64 + (s.width as f64 - size.width as f64) / 2.0;
        let y = p.y as f64 + (s.height as f64 - size.height as f64) / 2.0;
        let _ = window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
    }
}

/// FIX (bug: al encender en el 2K y conmutar al 4K el gadget quedaba "chico" y
/// más a la izquierda hasta mover el slider de tamaño): al conmutar monitores
/// en caliente (DisplaySwitch /external ↔ /internal, Win+P) Windows NO siempre
/// mueve la ventana — si la posición cae dentro del monitor nuevo, no se genera
/// evento Moved — y el WM_DPICHANGED que tao procesa puede no redimensionar
/// (p. ej. con "Mostrar contenido de ventana mientras se arrastra" desactivado).
/// Resultado: la ventana conservaba el tamaño físico y la posición del monitor
/// anterior ("chico" en el 4K al 150%, desplazado a la izquierda).
///
/// Esta función compara la clave del monitor actual con la última registrada en
/// `mon_state`; si cambió, devuelve la posición guardada para el monitor destino
/// (o centra si no existe) y RE-APLICA el tamaño intencionado recalculado contra
/// el monitor/DPI nuevos. Idempotente: si el monitor no cambió, no hace nada.
/// Segura desde varios hilos (evento ScaleFactorChanged + worker): la decisión
/// de actuar se toma bajo lock, así que solo un hilo hace el trabajo. Devuelve
/// `true` si detectó cambio de monitor y actuó.
fn reconcile_monitor(
    app: &tauri::AppHandle,
    mon_state: &std::sync::Mutex<(Option<String>, u64)>,
) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    let Some(cur_key) = current_monitor_key(&window) else {
        return false;
    };
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    {
        let Ok(mut st) = mon_state.lock() else {
            return false;
        };
        if st.0.as_deref() == Some(cur_key.as_str()) {
            return false; // mismo monitor: nada que reconciliar
        }
        st.0 = Some(cur_key.clone());
        // Suprime el guardado de posiciones transitorias tras restaurar.
        st.1 = now_ms.saturating_add(800);
    }
    // Posición: la guardada para el monitor destino (o centrar si no existe).
    if !restore_position_for_key(app, &window, Some(&cur_key)) {
        center_on_current_monitor(&window);
    }
    // Tamaño: recalculado contra el monitor/DPI nuevos. Sin esto la ventana
    // quedaba con el tamaño físico del monitor anterior.
    let pct = load_config(app).size_pct;
    apply_intended_size(&window, pct);
    true
}

fn apply_accent(app: &tauri::AppHandle, state: &MenuState, idx: usize) {
    let mut cfg = load_config(app);
    cfg.accent = ACCENT_NAMES[idx].to_string();
    save_config(app, &cfg);
    // El frontend escucha este evento y re-pinta el acento vía CSS variable.
    let _ = app.emit("cardynox:set-accent", cfg.accent.clone());
    for (i, item) in state.accent.iter().enumerate() {
        let _ = item.set_checked(i == idx);
    }
}

/// Alterna la visibilidad de un elemento de UI (submenú "Ocultar UI").
/// A diferencia de opacidad/tamaño/color (selección única), esto es toggle
/// por elemento: checked = oculto. El estado se persiste.
fn apply_hide_ui(app: &tauri::AppHandle, state: &MenuState, idx: usize) {
    let mut cfg = load_config(app);
    let now_hidden = !cfg.hidden_ui[idx];
    cfg.hidden_ui[idx] = now_hidden;
    save_config(app, &cfg);
    // El frontend escucha este evento y muestra/oculta el elemento.
    // Payload: [índice, oculto].
    let _ = app.emit("cardynox:set-ui-hidden", (idx, now_hidden));
    let _ = state.hidden_ui[idx].set_checked(now_hidden);
}

/// Aplica el cambio de idioma desde la bandeja (submenú Idioma): persiste,
/// re-etiqueta el menú de la bandeja en su lugar y emite el evento para que
/// el frontend (gadget + ventana SGDB) traduzca estático y dinámico.
fn apply_lang(app: &tauri::AppHandle, state: &MenuState, idx: usize) {
    let code = LANGS[idx].to_string();
    let mut cfg = load_config(app);
    cfg.lang = code.clone();
    save_config(app, &cfg);
    relabel_menu(state, &code);
    // El label de Ocultar/Mostrar depende del idioma + visibilidad: refrescar.
    update_toggle_vis_label(state, app);
    // Payload: el código ("es" | "en").
    let _ = app.emit("cardynox:set-lang", code);
    for (i, item) in state.lang_items.iter().enumerate() {
        let _ = item.set_checked(i == idx);
    }
}

/// Toggle "Animar Portadas" (bandeja): persiste el estado y lo emite al frontend.
/// Checked = animación activa. El movimiento en sí lo ejecuta el carrusel JS.
fn apply_animate(app: &tauri::AppHandle, state: &MenuState, on: bool) {
    let mut cfg = load_config(app);
    cfg.auto_animate = on;
    save_config(app, &cfg);
    let _ = app.emit("cardynox:set-auto-animate", on);
    let _ = state.animate.set_checked(on);
}

/// Re-etiqueta toda la bandeja a `lang` ("es" | "en"): nombres de submenús,
/// items de tamaño/color/ocultar-UI (las claves canónicas no cambian — solo el
/// display se traduce) y los items de primer nivel. Los items de idioma,
/// en cambio, siempre se muestran en su propio idioma (UX estándar).
fn toggle_vis_label(lang: &str, visible: bool) -> String {
    match (lang, visible) {
        ("en", true) => "Hide".into(),
        ("en", false) => "Show".into(),
        (_, true) => "Ocultar".into(),
        (_, false) => "Mostrar".into(),
    }
}

fn relabel_menu(state: &MenuState, lang: &str) {
    let en = lang == "en";
    state.autostart.set_text(if en { "Start with Windows" } else { "Iniciar con Windows" }).ok();
    state.size_item.set_text(if en { "Size" } else { "Tamaño" }).ok();
    state.op_submenu.set_text(if en { "Opacity" } else { "Opacidad" }).ok();
    state.accent_submenu.set_text("Color").ok();
    state.hidden_submenu.set_text(if en { "Hide UI" } else { "Ocultar UI" }).ok();
    state.lang_submenu.set_text(if en { "Language" } else { "Idioma" }).ok();
    for (i, item) in state.accent.iter().enumerate() {
        let label = if en { ACCENT_NAMES_EN[i] } else { ACCENT_NAMES[i] };
        item.set_text(label).ok();
    }
    for (i, item) in state.hidden_ui.iter().enumerate() {
        let label = if en { HIDDEN_UI_NAMES_EN[i] } else { HIDDEN_UI_NAMES[i] };
        item.set_text(label).ok();
    }
    // Cada idioma se muestra siempre en su propio idioma.
    for (i, item) in state.lang_items.iter().enumerate() {
        item.set_text(if i == 0 { "Español" } else { "English" }).ok();
    }
    state.sgdb.set_text(if en { "Enable SGDB" } else { "Activar SGDB" }).ok();
    state.blocked.set_text(if en { "Blocked games" } else { "Juegos bloqueados" }).ok();
    state.refresh.set_text(if en { "Refresh games" } else { "Actualizar Juegos" }).ok();
    state.animate.set_text(if en { "Animate covers" } else { "Animar Portadas" }).ok();
    state.quit.set_text(if en { "Quit" } else { "Cerrar" }).ok();
}

// ---------------------------------------------------------------------------
// Autostart (registro HKCU\...\Run)
// ---------------------------------------------------------------------------

#[cfg(target_os = "windows")]
fn is_autostart_enabled() -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(run) = hkcu.open_subkey(RUN_KEY) else { return false };
    run.get_value::<String, &str>("CardynoxLauncher").is_ok()
}

#[cfg(target_os = "windows")]
fn set_autostart(enabled: bool) -> Result<(), String> {
    use winreg::enums::{KEY_SET_VALUE, HKEY_CURRENT_USER};
    use winreg::RegKey;
    const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (run, _) = hkcu.create_subkey_with_flags(RUN_KEY, KEY_SET_VALUE)
        .map_err(|e| e.to_string())?;
    if enabled {
        let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
        run.set_value("CardynoxLauncher", &format!("\"{}\"", exe_path.to_string_lossy()))
            .map_err(|e| e.to_string())?;
    } else {
        let _ = run.delete_value("CardynoxLauncher");
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn is_autostart_enabled() -> bool { false }

#[cfg(not(target_os = "windows"))]
fn set_autostart(_enabled: bool) -> Result<(), String> { Err("no soportado".into()) }

/// Actualiza el label del item Ocultar/Mostrar según visibilidad e idioma.
fn update_toggle_vis_label(state: &MenuState, app: &tauri::AppHandle) {
    let window = match app.get_webview_window("main") {
        Some(w) => w,
        None => return,
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    let cfg = load_config(app);
    let label = toggle_vis_label(&cfg.lang, visible && !minimized);
    state.toggle_vis.set_text(label).ok();
}

/// Oculta o muestra el gadget + actualiza el label del menú.
fn do_toggle_visibility(app: &tauri::AppHandle, state: &MenuState) {
    let window = match app.get_webview_window("main") {
        Some(w) => w,
        None => return,
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    if visible && !minimized {
        save_window_position(app);
        let _ = window.hide();
    } else {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    update_toggle_vis_label(state, app);
}

/// Alterna autostart y actualiza checkmark.
fn do_autostart(_app: &tauri::AppHandle, state: &MenuState) {
    let current = is_autostart_enabled();
    let new_state = !current;
    if let Err(e) = set_autostart(new_state) {
        eprintln!("[cardynox] Autostart error: {e}");
    }
    let _ = state.autostart.set_checked(new_state);
}

// ---------------------------------------------------------------------------
// Bandeja del sistema
// ---------------------------------------------------------------------------

fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let icon = app
        .default_window_icon()
        .cloned()
        .expect("el ícono por defecto debe existir (bundle.icon en tauri.conf.json)");

    let cfg = load_config(app);

    // Submenú Opacidad: 20% / 40% / 60% / 80% / 100%.
    let opacity_items: Vec<CheckMenuItem<Wry>> = OPACITY_STEPS
        .iter()
        .enumerate()
        .map(|(i, pct)| {
            CheckMenuItemBuilder::with_id(format!("op-{i}"), format!("{pct}%"))
                .checked(*pct == cfg.opacity)
                .build(app)
        })
        .collect::<tauri::Result<Vec<_>>>()?;

    // Tamaño: item único que abre una popup con slider (0%..100%).
    let size_item = MenuItem::with_id(
        app,
        "size",
        if cfg.lang == "en" { "Size" } else { "Tamaño" },
        true,
        None::<&str>,
    )?;

    // Submenú Color: 10 acentos (violeta es el default).
    let accent_items: Vec<CheckMenuItem<Wry>> = ACCENT_NAMES
        .iter()
        .enumerate()
        .map(|(i, name)| {
            CheckMenuItemBuilder::with_id(format!("acc-{i}"), name.to_string())
                .checked(*name == cfg.accent)
                .build(app)
        })
        .collect::<tauri::Result<Vec<_>>>()?;

    // Submenú Ocultar UI: toggle por elemento. Checked = oculto.
    let hidden_items: Vec<CheckMenuItem<Wry>> = HIDDEN_UI_NAMES
        .iter()
        .enumerate()
        .map(|(i, name)| {
            CheckMenuItemBuilder::with_id(format!("hidd-{i}"), *name)
                .checked(cfg.hidden_ui[i])
                .build(app)
        })
        .collect::<tauri::Result<Vec<_>>>()?;

    let op_submenu = Submenu::with_items(
        app,
        "Opacidad",
        true,
        &opacity_items
            .iter()
            .map(|i| i as &dyn IsMenuItem<Wry>)
            .collect::<Vec<_>>(),
    )?;

    let accent_submenu = Submenu::with_items(
        app,
        "Color",
        true,
        &accent_items
            .iter()
            .map(|i| i as &dyn IsMenuItem<Wry>)
            .collect::<Vec<_>>(),
    )?;

    let hidden_submenu = Submenu::with_items(
        app,
        "Ocultar UI",
        true,
        &hidden_items
            .iter()
            .map(|i| i as &dyn IsMenuItem<Wry>)
            .collect::<Vec<_>>(),
    )?;

    // Submenú Idioma: Español / English (cada item en su propio idioma).
    let lang_items: Vec<CheckMenuItem<Wry>> = (0..LANGS.len())
        .map(|i| {
            let label = if i == 0 { "Español" } else { "English" };
            CheckMenuItemBuilder::with_id(format!("lang-{i}"), label)
                .checked(cfg.lang == LANGS[i])
                .build(app)
        })
        .collect::<tauri::Result<Vec<_>>>()?;

    let lang_submenu = Submenu::with_items(
        app,
        if cfg.lang == "en" { "Language" } else { "Idioma" },
        true,
        &lang_items
            .iter()
            .map(|i| i as &dyn IsMenuItem<Wry>)
            .collect::<Vec<_>>(),
    )?;

    let quit = MenuItem::with_id(app, "quit", "Cerrar", true, None::<&str>)?;
    // Opción para configurar la key de SteamGridDB (abre una ventana aparte).
    let sgdb_item = MenuItem::with_id(
        app,
        "sgdb",
        "Activar SGDB",
        true,
        None::<&str>,
    )?;

    // Opción "Juegos bloqueados": lista los juegos sacados del launcher y
    // permite re-habilitarlos (ventana aparte). El label se traduce en vivo.
    let blocked_item = MenuItem::with_id(
        app,
        "blocked",
        if cfg.lang == "en" { "Blocked games" } else { "Juegos bloqueados" },
        true,
        None::<&str>,
    )?;

    // Opción "Actualizar Juegos": re-escanea y detecta juegos nuevos.
    let refresh_item = MenuItem::with_id(
        app,
        "refresh-games",
        if cfg.lang == "en" { "Refresh games" } else { "Actualizar Juegos" },
        true,
        None::<&str>,
    )?;

    // Toggle "Animar Portadas": las portadas avanzan solas de derecha a izq.
    let animate_item = CheckMenuItemBuilder::with_id(
        "animate",
        if cfg.lang == "en" { "Animate covers" } else { "Animar Portadas" },
    )
    .checked(cfg.auto_animate)
    .build(app)?;

    // Item Ocultar/Mostrar (primer item del menú; el texto se actualiza dinámicamente).
    let initial_vis_label = toggle_vis_label(&cfg.lang, true); // al arrancar siempre visible
    let toggle_vis_item = MenuItem::with_id(app, "toggle-vis", initial_vis_label, true, None::<&str>)?;

    // Item Iniciar con Windows (checkable; checked = autostart activo).
    let auto_enabled = is_autostart_enabled();
    let autostart_item = CheckMenuItemBuilder::with_id("autostart", "Iniciar con Windows")
        .checked(auto_enabled)
        .build(app)?;

    let sep = PredefinedMenuItem::separator(app)?;

    let menu = Menu::with_items(
        app,
        &[
            &toggle_vis_item as &dyn IsMenuItem<Wry>,
            &autostart_item as &dyn IsMenuItem<Wry>,
            &sep as &dyn IsMenuItem<Wry>,
            &op_submenu as &dyn IsMenuItem<Wry>,
            &size_item as &dyn IsMenuItem<Wry>,
            &accent_submenu as &dyn IsMenuItem<Wry>,
            &hidden_submenu as &dyn IsMenuItem<Wry>,
            &lang_submenu as &dyn IsMenuItem<Wry>,
            &sgdb_item as &dyn IsMenuItem<Wry>,
            &blocked_item as &dyn IsMenuItem<Wry>,
            &refresh_item as &dyn IsMenuItem<Wry>,
            &animate_item as &dyn IsMenuItem<Wry>,
            &quit as &dyn IsMenuItem<Wry>,
        ],
    )?;

    // Estado compartido: el handler lo usa para los checkmarks y el
    // relabeling en vivo al cambiar de idioma.
    app.manage(MenuState {
        toggle_vis: toggle_vis_item,
        autostart: autostart_item,
        size_item,
        opacity: opacity_items,
        accent: accent_items,
        hidden_ui: hidden_items,
        op_submenu,
        accent_submenu,
        hidden_submenu,
        lang_submenu,
        lang_items,
        sgdb: sgdb_item,
        blocked: blocked_item,
        refresh: refresh_item,
        animate: animate_item,
        quit,
    });

    // Si el idioma persistido es inglés, la bandeja arranca re-etiquetada.
    // (El frontend lo recibe vía get_gadget_config → cfg.lang.)
    if cfg.lang == "en" {
        relabel_menu(&app.state::<MenuState>(), "en");
    }

    TrayIconBuilder::new()
        .tooltip("Cardynox Launcher")
        .icon(icon)
        .menu(&menu)
        // Clic izquierdo = mostrar/ocultar ventana; clic derecho = menú.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let state = app.state::<MenuState>();
            match event.id.as_ref() {
                "toggle-vis" => {
                    do_toggle_visibility(app, &state);
                }
                "autostart" => {
                    do_autostart(app, &state);
                }
                "quit" => {
                    // Guardar posición final antes de salir (cubre el caso
                    // donde el Moved handler no alcanzó a escribir).
                    save_window_position(app);
                    app.exit(0);
                }
                id if id.starts_with("op-") => {
                    if let Ok(idx) = id[3..].parse::<usize>() {
                        if idx < OPACITY_STEPS.len() {
                            apply_opacity(app, &state, idx);
                        }
                    }
                }
                "size" => {
                    let _ = show_size_window(app);
                }
                id if id.starts_with("acc-") => {
                    if let Ok(idx) = id[4..].parse::<usize>() {
                        if idx < ACCENT_NAMES.len() {
                            apply_accent(app, &state, idx);
                        }
                    }
                }
                id if id.starts_with("hidd-") => {
                    if let Ok(idx) = id[5..].parse::<usize>() {
                        if idx < HIDDEN_UI_NAMES.len() {
                            apply_hide_ui(app, &state, idx);
                        }
                    }
                }
                id if id.starts_with("lang-") => {
                    if let Ok(idx) = id[5..].parse::<usize>() {
                        if idx < LANGS.len() {
                            apply_lang(app, &state, idx);
                        }
                    }
                }
                "sgdb" => {
                    if let Err(e) = show_sgdb_window(app) {
                        eprintln!("[cardynox] No se pudo abrir la ventana de SGDB: {e}");
                    }
                }
                "blocked" => {
                    if let Err(e) = show_blocked_window(app) {
                        eprintln!("[cardynox] No se pudo abrir la ventana de juegos bloqueados: {e}");
                    }
                }
                "refresh-games" => {
                    // Emitir evento al frontend para que re-escanee y refresque el carrusel.
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.emit("cardynox:games-changed", ());
                    }
                }
                "animate" => {
                    // Toggle desde el checkmark (source of truth = config).
                    let now_on = !load_config(app).auto_animate;
                    apply_animate(app, &state, now_on);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            let is_left_release = matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } | TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            );
            if !is_left_release {
                return;
            }
            let app = tray.app_handle();
            let Some(window) = app.get_webview_window("main") else {
                return;
            };
            // Toggle: visible -> ocultar; oculta/minimizada -> mostrar.
            let visible = window.is_visible().unwrap_or(false);
            let minimized = window.is_minimized().unwrap_or(false);
            if visible && !minimized {
                save_window_position(app);
                let _ = window.hide();
            } else {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
                // La config siempreOnBottom:tao intercepta WM_WINDOWPOSCHANGING y
                // devuelve la ventana al fondo del Z-order en cada cambio.
            }
            // Mantiene el label del menú sincronizado con la visibilidad.
            let state = app.state::<MenuState>();
            update_toggle_vis_label(&state, app);
        })
        .build(app)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Punto de entrada
// ---------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_games,
            launch_game,
            get_gadget_config,
            get_sgdb_key,
            set_sgdb_key,
            check_sgdb_key,
            open_external,
            set_custom_cover,
            get_custom_covers,
            remove_custom_cover,
            get_cover_pans,
            save_cover_pan,
            clear_cover_pan,
            get_game_details,
            open_install_folder,
            rename_game,
            set_launch_exe,
            pick_exe,
            set_launch_args,
            get_launch_args,
            remove_game,
            add_game,
            resolve_covers,
            set_size_pct,
            get_blocked_games,
            unblock_game,
            discard_blocked
        ])
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app_handle, _args, _cwd| {
            // Segunda instancia intentó arrancar: trae la ventana existente a
            // primer plano (show + unminimize + focus) en vez de crear un gadget nuevo.
            if let Some(window) = app_handle.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            setup_tray(app.handle())?;
            // Arranca con visible:false en la config y se muestra acá; el
            // siempreOnBottom de la config (tao) la mantiene debajo de todas
            // las ventanas normales en cada cambio de Z-order.
            if let Some(window) = app.get_webview_window("main") {
                // Gadget tipo escritorio: fuera de "Apps"/Alt-Tab del
                // Administrador de tareas → aparece como proceso en segundo plano.
                win32_window_style::apply(&window);
                let cfg = load_config(app.handle());
                // Aplica tamaño según porcentaje + monitor actual.
                apply_intended_size(&window, cfg.size_pct);
                // Restaura posición guardada (o centra si no hay / off-screen).
                restore_position(&window);

                // Estado compartido para detectar cambios de monitor en caliente
                // (p. ej. DisplaySwitch /external ↔ /internal, que deposite la
                // ventana en otro monitor sin reiniciar la app):
                // (clave del monitor donde quedó la ventana, timestamp en ms
                // hasta el que se suprime el guardado tras restaurar). Se
                // inicializa con el monitor resultante del restore inicial.
                let mon_state = std::sync::Arc::new(std::sync::Mutex::new((
                    None::<String>,
                    0u64,
                )));
                {
                    let mut st = mon_state.lock().unwrap();
                    st.0 = current_monitor_key(&window);
                }

                // FIX (bug: el gadget se achica al cambiar de Hz 60→120): Windows trata
                // al 4K como "otro monitor" y redimensiona la ventana física. Sin esto,
                // el frontend (applyUiScale) achica el contenido y se acumula en cada
                // cambio. Re-aplicamos el tamaño intencionado ante cada resize de la
                // ventana, con tolerancia de 4px lógicos (evita loop) y debounce 200ms.
                //
                // FIX (bug: encender en 2K y pasar al 4K dejaba el gadget "chico" y más
                // a la izquierda): además, ante ScaleFactorChanged (WM_DPICHANGED: cambio
                // de DPI/monitor en caliente) reconciliamos posición + tamaño de inmediato,
                // porque Windows puede no mover la ventana y tao puede no redimensionarla.
                let apph = app.handle();
                let last_fix = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));
                {
                    let h2 = apph.clone();
                    let lf = last_fix.clone();
                    let ms2 = mon_state.clone();
                    window.on_window_event(move |event| {
                        match event {
                            tauri::WindowEvent::ScaleFactorChanged { .. } => {
                                reconcile_monitor(&h2, &ms2);
                            }
                            tauri::WindowEvent::Resized(phys) => {
                                let now_ms = std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .map(|d| d.as_millis() as u64)
                                    .unwrap_or(0);
                                if now_ms.saturating_sub(lf.load(std::sync::atomic::Ordering::Relaxed)) < 200 {
                                    return;
                                }
                                let Some(win) = h2.get_webview_window("main") else { return };
                                let pct = load_config(&h2).size_pct;
                                let (Ok(scale), Some((w, h))) =
                                    (win.scale_factor(), intended_logical_size(&win, pct)) else { return };
                                if !(scale > 0.0) {
                                    return;
                                }
                                let cw = phys.width as f64 / scale;
                                let ch = phys.height as f64 / scale;
                                if (cw - w).abs() > 4.0 || (ch - h).abs() > 4.0 {
                                    let _ = win.set_size(LogicalSize::new(w, h));
                                    lf.store(now_ms, std::sync::atomic::Ordering::Relaxed);
                                    log_size_correction(&h2, now_ms, cw, ch, w, h, scale);
                                }
                            }
                            _ => {}
                        }
                    });
                }

                // FIX (posición no persistía tras reinicio): el handler Moved
                // avisa a un worker, que guarda la posición 250ms después de
                // que el movimiento se detiene. Antes se escribía el config
                // completo en CADA evento Moved (60–125 escrituras/seg durante
                // un drag); ahora hay una sola escritura por drag y la posición
                // final queda garantizada (el worker drena hasta el silencio).
                //
                // FIX (DisplaySwitch /external ↔ /internal): al conmutar
                // monitores Windows deposite la ventana en otro monitor y el
                // Moved resultante guardaba ESA posición transitoria sobre la
                // buena del monitor destino. El worker ahora compara la clave
                // del monitor actual con la última conocida: si cambió, no
                // guarda — restaura la posición guardada para el monitor
                // destino (o lo centra si es la primera vez que lo pisa).
                //
                // FIX (bug: encender en 2K y pasar al 4K dejaba el gadget chico
                // y desplazado): el worker además hace tick cada 1s y llama a
                // reconcile_monitor (posición + tamaño). Windows a veces NO
                // mueve la ventana al conmutar (posición aún válida en el
                // monitor nuevo → no hay Moved que despierte al worker); el
                // tick la reconcilia en ≤1s aunque no llegue ningún evento.
                {
                    let (tx, rx) = std::sync::mpsc::channel::<()>();
                    {
                        let tx2 = tx.clone();
                        window.on_window_event(move |event| {
                            let tauri::WindowEvent::Moved(_pos) = event else { return };
                            let _ = tx2.send(());
                        });
                    }
                    let h3 = apph.clone();
                    let ms = mon_state.clone();
                    std::thread::Builder::new()
                        .stack_size(64 * 1024)
                        .spawn(move || {
                            loop {
                                // Espera un Moved; si no llega en 1s, revisa
                                // igual el monitor (respaldo para cambios de
                                // topología que no generan ningún evento).
                                let got_moved = match rx.recv_timeout(std::time::Duration::from_millis(1000)) {
                                    Ok(()) => true,
                                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => false,
                                    Err(_) => return, // canal cerrado (shutdown)
                                };
                                if got_moved {
                                    // Drena eventos hasta 250ms de silencio → la
                                    // posición ya es estable, no las intermedias.
                                    while rx
                                        .recv_timeout(std::time::Duration::from_millis(250))
                                        .is_ok()
                                    {}
                                }
                                // Cambio de monitor (con o sin Moved): reconciliar
                                // posición + tamaño. Idempotente; si el monitor no
                                // cambió, devuelve false sin tocar nada.
                                if reconcile_monitor(&h3, &ms) {
                                    continue;
                                }
                                if !got_moved {
                                    // Tick de respaldo sin cambios: no guardar.
                                    continue;
                                }
                                // Moved sin cambio de monitor → drag normal:
                                // guardar la posición, salvo dentro de la ventana
                                // de supresión tras un cambio de monitor (los Moved
                                // del propio re-posiciona no deben sobrescribir).
                                let now_ms = std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .map(|d| d.as_millis() as u64)
                                    .unwrap_or(0);
                                let suppress = {
                                    let Ok(st) = ms.lock() else { continue };
                                    now_ms < st.1
                                };
                                if suppress {
                                    continue;
                                }
                                save_window_position(&h3);
                            }
                        })
                        .ok();
                }

                let _ = window.show();

                // FIX: Windows puede re-posicionar la ventana durante show()
                // (especialmente con transparent + alwaysOnBottom). Re-aplicar
                // la posición guardada inmediatamente tras hacerla visible.
                restore_position(&window);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error al iniciar Cardynox Launcher");
}
