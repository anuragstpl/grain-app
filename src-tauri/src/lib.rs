//! Grain: the app's commands. The screens (src/) run the camera and develop each photo with
//! the film shader; this side writes the EXIF tags, keeps the roll, and hands files to the
//! gallery and the share sheet.

use grain_core::exif::{add_exif, jpeg_size, ExifMeta};
use grain_core::{Film, Roll, RollView, Shot};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request};
use tauri::{Manager, State};

struct App {
    roll: Mutex<Roll>,
    data: PathBuf,
    cache: PathBuf,
}

impl App {
    fn roll_path(&self) -> PathBuf {
        self.data.join("roll.json")
    }

    fn save(&self, r: &Roll) -> Res<()> {
        r.save(&self.roll_path()).map_err(|e| format!("Could not save the roll: {e}"))
    }

    fn view(&self, r: &Roll) -> View {
        View { roll: r.view(), data_dir: self.data.to_string_lossy().into_owned() }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View {
    #[serde(flatten)]
    roll: RollView,
    /// Absolute folder the `preview` paths are relative to.
    data_dir: String,
}

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Ids come from the screens; keep them to safe file-name characters.
fn safe_id(id: &str) -> Res<&str> {
    if !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Ok(id)
    } else {
        Err("bad id".into())
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The request body as bytes. Desktop and iOS send it raw; Android's WebView cannot hand a
/// request body to the app, so there the page sends `{ "base64": "..." }` as JSON instead.
fn body_bytes<'a>(request: &'a Request<'_>) -> Option<std::borrow::Cow<'a, [u8]>> {
    use base64::Engine;
    use std::borrow::Cow;
    match request.body() {
        InvokeBody::Raw(b) => Some(Cow::Borrowed(b.as_slice())),
        InvokeBody::Json(v) => match v.get("base64").and_then(|s| s.as_str()) {
            Some(s) => base64::engine::general_purpose::STANDARD.decode(s).ok().map(Cow::Owned),
            None => v
                .as_array()?
                .iter()
                .map(|n| n.as_u64().and_then(|n| u8::try_from(n).ok()))
                .collect::<Option<Vec<u8>>>()
                .map(Cow::Owned),
        },
    }
}

#[tauri::command]
fn films() -> Vec<Film> {
    grain_core::films()
}

#[tauri::command]
fn roll(state: State<App>) -> View {
    // Files shared or developed in earlier sessions are no longer needed.
    let _ = std::fs::remove_dir_all(state.cache.join("share"));
    let r = state.roll.lock().unwrap();
    state.view(&r)
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct ShotMeta {
    taken_ms: i64,
    tz_offset_min: i32,
    film: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Written {
    /// Absolute path (for the gallery and sharing).
    path: String,
    /// Path relative to the data folder.
    rel: String,
    width: u32,
    height: u32,
}

/// Writes one JPEG of a shot. Body: the JPEG bytes. Headers: `x-kind` ("full" for the
/// gallery copy, "preview" for the Roll screen), `x-id`, and `x-meta` (URL-encoded JSON).
#[tauri::command]
fn photo_file(state: State<App>, request: Request<'_>) -> Res<Written> {
    let Some(bytes) = body_bytes(&request) else {
        return Err("expected the image bytes".into());
    };
    let bytes: &[u8] = &bytes;
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let kind = header("x-kind");
    let id = header("x-id");
    let id = safe_id(&id)?;
    let meta: ShotMeta = serde_json::from_str(&percent_decode(&header("x-meta"))).unwrap_or_default();

    let (base, rel) = match kind.as_str() {
        "full" => (&state.cache, format!("shots/{id}.jpg")),
        "preview" => (&state.data, format!("previews/{id}.jpg")),
        _ => return Err("unknown kind".into()),
    };
    let film = grain_core::film::find(&meta.film).map(|f| f.name.to_string());
    let exif = ExifMeta {
        taken_ms: meta.taken_ms,
        tz_offset_min: meta.tz_offset_min,
        film: film.map(|n| format!("{n} film")),
        description: None,
    };
    let out = add_exif(bytes, &exif).map_err(err)?;
    let path = base.join(&rel);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(err)?;
    }
    std::fs::write(&path, &out).map_err(|e| format!("Could not save the photo: {e}"))?;
    let (width, height) = jpeg_size(&out).unwrap_or((0, 0));
    Ok(Written { path: path.to_string_lossy().into_owned(), rel, width, height })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewShot {
    id: String,
    film: String,
    taken_ms: i64,
    width: u32,
    height: u32,
    source: String,
    uri: Option<String>,
}

/// Adds a developed shot to the roll once its files are written (and the gallery copy saved).
#[tauri::command]
fn shot_commit(state: State<App>, shot: NewShot) -> Res<View> {
    let id = safe_id(&shot.id)?.to_string();
    let mut r = state.roll.lock().unwrap();
    r.add(Shot {
        preview: format!("previews/{id}.jpg"),
        id: id.clone(),
        film: shot.film,
        taken_ms: shot.taken_ms,
        uri: shot.uri,
        width: shot.width,
        height: shot.height,
        source: if shot.source == "import" { "import".into() } else { "camera".into() },
        roll: 0,
        frame: 0,
    });
    state.save(&r)?;
    let _ = std::fs::remove_file(state.cache.join(format!("shots/{id}.jpg")));
    Ok(state.view(&r))
}

/// Removes a shot's temporary files if developing or saving it failed half way.
#[tauri::command]
fn shot_discard(state: State<App>, id: String) -> Res<()> {
    let id = safe_id(&id)?;
    let _ = std::fs::remove_file(state.cache.join(format!("shots/{id}.jpg")));
    let _ = std::fs::remove_file(state.data.join(format!("previews/{id}.jpg")));
    Ok(())
}

/// Takes a shot off the Roll screen and deletes the preview. The gallery copy stays.
#[tauri::command]
fn shot_delete(state: State<App>, id: String) -> Res<View> {
    let mut r = state.roll.lock().unwrap();
    if let Some(s) = r.delete(&id) {
        state.save(&r)?;
        let _ = std::fs::remove_file(state.data.join(&s.preview));
    }
    Ok(state.view(&r))
}

#[tauri::command]
fn new_roll(state: State<App>) -> Res<View> {
    let mut r = state.roll.lock().unwrap();
    r.new_roll();
    state.save(&r)?;
    Ok(state.view(&r))
}

/// A copy of the preview in the share folder, for shots whose gallery copy is missing.
#[tauri::command]
fn share_preview(state: State<App>, id: String) -> Res<String> {
    let id = safe_id(&id)?;
    let src = {
        let r = state.roll.lock().unwrap();
        r.get(id).map(|s| state.data.join(&s.preview)).ok_or("That photo is no longer on the roll.")?
    };
    let dir = state.cache.join("share");
    std::fs::create_dir_all(&dir).map_err(err)?;
    let dest = dir.join(format!("Grain {id}.jpg"));
    std::fs::copy(src, &dest).map_err(|e| format!("Could not prepare the photo: {e}"))?;
    Ok(dest.to_string_lossy().into_owned())
}

fn app_dirs(app: &tauri::App) -> (PathBuf, PathBuf) {
    let data = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("grain"));
    let cache = app.path().app_cache_dir().unwrap_or_else(|_| data.join("cache"));
    (data, cache)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_mobilekit::init())
        .setup(|app| {
            let (data, cache) = app_dirs(app);
            let _ = std::fs::create_dir_all(&data);
            let _ = std::fs::create_dir_all(&cache);
            let roll = Roll::load(&data.join("roll.json"));
            app.manage(App { roll: Mutex::new(roll), data, cache });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            films,
            roll,
            photo_file,
            shot_commit,
            shot_discard,
            shot_delete,
            new_roll,
            share_preview,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Grain");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_headers() {
        assert_eq!(percent_decode("%7B%22film%22%3A%22gold200%22%7D"), "{\"film\":\"gold200\"}");
        assert!(safe_id("m2x9-ab_1").is_ok());
        assert!(safe_id("../etc").is_err());
        assert!(safe_id("").is_err());
    }
}
