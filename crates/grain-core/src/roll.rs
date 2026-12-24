//! The roll: every photo developed in Grain, in the order they were taken.
//!
//! Like a real camera, shots are counted in rolls of 36 frames. The counter is only for
//! fun: when a roll is full, the next shot starts a new one. The full-size photo lives in
//! the phone's gallery; Grain keeps a small preview for its own Roll screen.

use serde::{Deserialize, Serialize};
use std::path::Path;

pub const FRAMES_PER_ROLL: u32 = 36;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shot {
    pub id: String,
    pub film: String,
    pub taken_ms: i64,
    /// Preview JPEG, relative to the app's data folder.
    pub preview: String,
    /// The gallery copy (content URI on Android), once saved.
    #[serde(default)]
    pub uri: Option<String>,
    pub width: u32,
    pub height: u32,
    /// "camera" or "import".
    #[serde(default = "camera")]
    pub source: String,
    pub roll: u32,
    pub frame: u32,
}

fn camera() -> String {
    "camera".into()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Roll {
    /// Newest last.
    pub shots: Vec<Shot>,
    /// The roll being shot now, from 1.
    pub roll: u32,
    /// Frames used on that roll, 0..=36.
    pub used: u32,
}

impl Default for Roll {
    fn default() -> Self {
        Roll { shots: Vec::new(), roll: 1, used: 0 }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RollView {
    /// Newest first.
    pub shots: Vec<Shot>,
    pub roll: u32,
    pub frames_left: u32,
    pub total: usize,
}

impl Roll {
    pub fn load(path: &Path) -> Roll {
        std::fs::read(path)
            .ok()
            .and_then(|b| serde_json::from_slice::<Roll>(&b).ok())
            .map(|mut r| {
                r.roll = r.roll.max(1);
                r.used = r.used.min(FRAMES_PER_ROLL);
                r
            })
            .unwrap_or_default()
    }

    /// Writes to a temporary file first, so a crash never leaves half a list.
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec(self).unwrap_or_default())?;
        std::fs::rename(&tmp, path)
    }

    /// The roll and frame number the next shot will get (without using it up).
    pub fn next_frame(&self) -> (u32, u32) {
        if self.used >= FRAMES_PER_ROLL {
            (self.roll + 1, 1)
        } else {
            (self.roll, self.used + 1)
        }
    }

    /// Adds a shot, numbering it with the next frame. Returns the stored shot.
    pub fn add(&mut self, mut shot: Shot) -> Shot {
        let (roll, frame) = self.next_frame();
        self.roll = roll;
        self.used = frame;
        shot.roll = roll;
        shot.frame = frame;
        self.shots.retain(|s| s.id != shot.id);
        self.shots.push(shot.clone());
        shot
    }

    pub fn set_uri(&mut self, id: &str, uri: &str) -> bool {
        match self.shots.iter_mut().find(|s| s.id == id) {
            Some(s) => {
                s.uri = Some(uri.to_string());
                true
            }
            None => false,
        }
    }

    pub fn get(&self, id: &str) -> Option<&Shot> {
        self.shots.iter().find(|s| s.id == id)
    }

    /// Removes a shot from the roll (the gallery copy stays). Frame numbers don't change.
    pub fn delete(&mut self, id: &str) -> Option<Shot> {
        let i = self.shots.iter().position(|s| s.id == id)?;
        Some(self.shots.remove(i))
    }

    /// Starts a fresh roll of 36.
    pub fn new_roll(&mut self) {
        if self.used > 0 {
            self.roll += 1;
            self.used = 0;
        }
    }

    pub fn view(&self) -> RollView {
        RollView {
            shots: self.shots.iter().rev().cloned().collect(),
            roll: self.roll,
            frames_left: FRAMES_PER_ROLL - self.used.min(FRAMES_PER_ROLL),
            total: self.shots.len(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shot(id: &str) -> Shot {
        Shot {
            id: id.into(),
            film: "gold200".into(),
            taken_ms: 1,
            preview: format!("previews/{id}.jpg"),
            uri: None,
            width: 3000,
            height: 2000,
            source: "camera".into(),
            roll: 0,
            frame: 0,
        }
    }

    #[test]
    fn numbers_frames_and_rolls_over_after_36() {
        let mut r = Roll::default();
        for i in 0..36 {
            let s = r.add(shot(&format!("s{i}")));
            assert_eq!((s.roll, s.frame), (1, i + 1));
        }
        assert_eq!(r.view().frames_left, 0);
        assert_eq!(r.next_frame(), (2, 1));
        let s = r.add(shot("next"));
        assert_eq!((s.roll, s.frame), (2, 1));
        assert_eq!(r.view().frames_left, 35);
        assert_eq!(r.view().shots[0].id, "next");
    }

    #[test]
    fn new_roll_only_when_started() {
        let mut r = Roll::default();
        r.new_roll();
        assert_eq!((r.roll, r.used), (1, 0));
        r.add(shot("a"));
        r.new_roll();
        assert_eq!((r.roll, r.used), (2, 0));
    }

    #[test]
    fn uri_delete_and_round_trip() {
        let dir = std::env::temp_dir().join(format!("grain-roll-{}", std::process::id()));
        let path = dir.join("roll.json");
        let mut r = Roll::default();
        r.add(shot("a"));
        r.add(shot("b"));
        assert!(r.set_uri("a", "content://media/1"));
        assert!(!r.set_uri("zzz", "x"));
        assert_eq!(r.delete("b").unwrap().id, "b");
        assert!(r.delete("b").is_none());
        r.save(&path).unwrap();
        let back = Roll::load(&path);
        assert_eq!(back, r);
        assert_eq!(back.get("a").unwrap().uri.as_deref(), Some("content://media/1"));
        // Frame numbers are not reused after a delete.
        assert_eq!(back.next_frame(), (1, 3));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn bad_file_gives_an_empty_roll() {
        let dir = std::env::temp_dir().join(format!("grain-bad-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("roll.json");
        std::fs::write(&path, b"{not json").unwrap();
        assert_eq!(Roll::load(&path), Roll::default());
        std::fs::remove_dir_all(dir).ok();
    }
}
