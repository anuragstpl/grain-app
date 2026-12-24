//! Grain core: the film stocks, the roll of shots, and the EXIF tags written into each
//! developed photo. No platform code here, so all of it is tested with `cargo test`.

pub mod exif;
pub mod film;
pub mod roll;
pub mod time;

pub use film::{films, Film, Kind, Look};
pub use roll::{Roll, RollView, Shot, FRAMES_PER_ROLL};
