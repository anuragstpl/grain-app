//! The film stocks. Each one is a set of numbers for the developing shader (src/develop.ts),
//! which runs the same maths on the live viewfinder and on the full-size photo, so what you
//! see is what you get.
//!
//! The names are made up: they describe a look, not a real product.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Color,
    Slide,
    Mono,
    Instant,
    Digital,
}

/// How a stock turns light into colour. Every field is applied in this order:
/// exposure, white balance, channel curves (contrast, fade, roll-off), split toning,
/// saturation or black-and-white mix, then the optical effects (halation, vignette,
/// grain, softness).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    /// Stops, -1..1.
    pub exposure: f32,
    /// 0.6..1.6, around mid grey.
    pub contrast: f32,
    /// 0..1.8 (ignored for mono stocks).
    pub saturation: f32,
    /// -1 (blue) .. 1 (amber).
    pub warmth: f32,
    /// -1 (green) .. 1 (magenta).
    pub tint: f32,
    /// Lifted blacks, 0..0.3.
    pub fade: f32,
    /// Soft highlight shoulder, 0..1.
    pub rolloff: f32,
    /// Colour added to the shadows, each channel -0.15..0.15.
    pub shadows: [f32; 3],
    /// Colour added to the highlights, each channel -0.15..0.15.
    pub highlights: [f32; 3],
    /// Black-and-white channel mix; all zero for colour stocks.
    pub mono: [f32; 3],
    /// Grain strength 0..1 and size 1..3 (in pixels of a 1500 px wide image).
    pub grain: f32,
    pub grain_size: f32,
    /// Red glow around bright edges, 0..1.
    pub halation: f32,
    /// Darker corners, 0..1.
    pub vignette: f32,
    /// Lens softness, 0..1.
    pub soften: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Film {
    pub id: &'static str,
    pub name: &'static str,
    pub iso: u32,
    pub kind: Kind,
    /// One line for the film picker.
    pub blurb: &'static str,
    /// The colour of the canister in the picker, as #rrggbb.
    pub color: &'static str,
    pub look: Look,
}

const N: Look = Look {
    exposure: 0.0,
    contrast: 1.0,
    saturation: 1.0,
    warmth: 0.0,
    tint: 0.0,
    fade: 0.0,
    rolloff: 0.3,
    shadows: [0.0; 3],
    highlights: [0.0; 3],
    mono: [0.0; 3],
    grain: 0.25,
    grain_size: 1.4,
    halation: 0.1,
    vignette: 0.2,
    soften: 0.1,
};

const MONO: [f32; 3] = [0.30, 0.59, 0.11];

macro_rules! film {
    ($id:expr, $name:expr, $iso:expr, $kind:ident, $color:expr, $blurb:expr, { $($k:ident : $v:expr),* $(,)? }) => {
        Film {
            id: $id,
            name: $name,
            iso: $iso,
            kind: Kind::$kind,
            blurb: $blurb,
            color: $color,
            look: Look { $($k: $v,)* ..N },
        }
    };
}

/// Every stock, in picker order. Ids are stored with each photo, so never rename one.
pub fn films() -> Vec<Film> {
    vec![
        film!("gold200", "Gold 200", 200, Color, "#e8a317", "Warm, golden everyday colour", {
            warmth: 0.35, saturation: 1.15, contrast: 1.08, fade: 0.04,
            highlights: [0.05, 0.03, -0.03], shadows: [0.01, 0.0, -0.02], grain: 0.3 }),
        film!("portrait400", "Portrait 400", 400, Color, "#d97757", "Soft contrast and gentle skin tones", {
            warmth: 0.18, saturation: 0.88, contrast: 0.9, fade: 0.06, rolloff: 0.6,
            highlights: [0.03, 0.01, -0.01], shadows: [0.0, 0.01, 0.02], grain: 0.28, exposure: 0.15 }),
        film!("verde400", "Verde 400", 400, Color, "#3f8f5a", "Cool greens and magenta shadows", {
            warmth: -0.1, tint: -0.12, saturation: 1.05, contrast: 1.05, fade: 0.05,
            shadows: [0.03, -0.01, 0.04], highlights: [-0.01, 0.03, 0.0], grain: 0.35 }),
        film!("cine800t", "Cine 800T", 800, Color, "#2f5fa8", "Tungsten film: teal night, red glow", {
            warmth: -0.45, saturation: 1.0, contrast: 1.12, fade: 0.05,
            shadows: [-0.03, 0.02, 0.06], highlights: [0.06, 0.02, -0.02], halation: 0.55, grain: 0.4, grain_size: 1.7 }),
        film!("pastel160", "Pastel 160", 160, Color, "#e7a1b0", "Airy, faded and light", {
            exposure: 0.35, contrast: 0.78, saturation: 0.75, fade: 0.14, rolloff: 0.8,
            highlights: [0.02, 0.0, 0.02], shadows: [0.02, 0.03, 0.05], grain: 0.18 }),
        film!("ultra100", "Ultra 100", 100, Color, "#d4382c", "Punchy colour with fine grain", {
            saturation: 1.35, contrast: 1.18, warmth: 0.1, grain: 0.15, grain_size: 1.1, soften: 0.0 }),
        film!("peach200", "Peach 200", 200, Color, "#f4a381", "Pink highlights and warm skin", {
            warmth: 0.22, tint: 0.12, saturation: 0.95, contrast: 0.95, fade: 0.07,
            highlights: [0.06, 0.01, 0.01], shadows: [0.02, 0.0, 0.02], grain: 0.25 }),
        film!("disposable", "Disposable 400", 400, Color, "#f2c230", "Flash, green shadows, hard edges", {
            contrast: 1.22, saturation: 1.12, warmth: 0.05, fade: 0.03,
            shadows: [-0.02, 0.04, 0.0], vignette: 0.55, grain: 0.45, grain_size: 1.8, soften: 0.35 }),
        film!("expired98", "Expired '98", 400, Color, "#a0522d", "Out of date: faded with a colour cast", {
            exposure: 0.1, contrast: 0.9, saturation: 0.8, warmth: 0.3, tint: 0.2, fade: 0.16,
            shadows: [0.06, 0.0, 0.03], highlights: [0.05, 0.04, -0.05], grain: 0.6, grain_size: 2.0, vignette: 0.4, soften: 0.3 }),
        film!("golden", "Golden Hour", 200, Color, "#f39c12", "Sunset warmth all day long", {
            warmth: 0.65, saturation: 1.1, contrast: 1.04, fade: 0.04,
            highlights: [0.07, 0.04, -0.04], grain: 0.25, halation: 0.25 }),
        film!("seaside200", "Seaside 200", 200, Color, "#2bb3c0", "Cool cyan water, clean whites", {
            warmth: -0.3, tint: -0.05, saturation: 1.05, contrast: 1.02, fade: 0.05,
            shadows: [-0.02, 0.02, 0.05], highlights: [0.0, 0.02, 0.03], grain: 0.22 }),
        film!("lomo", "Lomo 100", 100, Color, "#8e44ad", "Saturated, dark corners, bold", {
            saturation: 1.45, contrast: 1.28, warmth: 0.1, vignette: 0.85,
            shadows: [0.0, 0.0, 0.05], grain: 0.3, soften: 0.2 }),
        film!("slide50", "Slide 50", 50, Slide, "#1e8449", "Deep blacks and rich colour", {
            saturation: 1.5, contrast: 1.35, rolloff: 0.1, warmth: 0.05,
            shadows: [0.0, 0.0, 0.02], grain: 0.1, grain_size: 1.0, vignette: 0.25, soften: 0.0 }),
        film!("chrome64", "Chrome 64", 64, Slide, "#c0392b", "Crisp, cool slide with strong reds", {
            saturation: 1.25, contrast: 1.25, warmth: -0.15, tint: 0.05,
            highlights: [0.02, 0.0, 0.02], grain: 0.12, grain_size: 1.1, soften: 0.0 }),
        film!("cross100", "Cross 100", 100, Slide, "#c7d11e", "Cross-processed: yellow light, blue shade", {
            saturation: 1.3, contrast: 1.35, tint: -0.1, fade: 0.02,
            shadows: [-0.04, 0.0, 0.09], highlights: [0.06, 0.07, -0.08], grain: 0.3, vignette: 0.35 }),
        film!("mono100", "Mono 100", 100, Mono, "#bdbdbd", "Smooth black and white, fine grain", {
            mono: MONO, contrast: 1.08, grain: 0.18, grain_size: 1.1, halation: 0.0 }),
        film!("silver400", "Silver 400", 400, Mono, "#7f8c8d", "Classic street black and white", {
            mono: [0.35, 0.55, 0.10], contrast: 1.2, grain: 0.45, grain_size: 1.6, vignette: 0.3, halation: 0.0 }),
        film!("noir3200", "Noir 3200", 3200, Mono, "#2c2c2c", "Hard contrast, heavy grain", {
            mono: [0.45, 0.45, 0.10], contrast: 1.5, exposure: -0.1, grain: 0.8, grain_size: 2.3, vignette: 0.5, halation: 0.0, soften: 0.2 }),
        film!("soft125", "Soft 125", 125, Mono, "#c8b89a", "Gentle grey with a warm paper tone", {
            mono: MONO, contrast: 0.85, fade: 0.08, highlights: [0.03, 0.015, -0.01], shadows: [0.02, 0.01, 0.0],
            grain: 0.25, halation: 0.0 }),
        film!("sepia", "Sepia 1920", 100, Mono, "#8b5a2b", "Old brown photographs", {
            mono: MONO, contrast: 0.95, fade: 0.1, highlights: [0.08, 0.04, -0.03], shadows: [0.07, 0.03, -0.02],
            grain: 0.45, grain_size: 1.8, vignette: 0.6, soften: 0.3, halation: 0.0 }),
        film!("instant", "Instant", 640, Instant, "#f5f0e1", "Soft instant print, cyan shadows", {
            exposure: 0.2, contrast: 0.85, saturation: 0.85, warmth: 0.12, fade: 0.12, rolloff: 0.7,
            shadows: [-0.02, 0.03, 0.05], highlights: [0.04, 0.02, -0.02], grain: 0.15, vignette: 0.35, soften: 0.35 }),
        film!("instantmono", "Instant Mono", 640, Instant, "#e0e0e0", "Black and white instant print", {
            mono: MONO, exposure: 0.15, contrast: 0.9, fade: 0.12, rolloff: 0.7, grain: 0.15, vignette: 0.35, soften: 0.35, halation: 0.0 }),
        film!("ccd2004", "CCD 2004", 100, Digital, "#5dade2", "Early digital camera with flash", {
            exposure: 0.2, contrast: 1.12, saturation: 1.1, warmth: -0.12, rolloff: 0.0,
            highlights: [-0.01, 0.01, 0.04], grain: 0.12, grain_size: 1.0, vignette: 0.1, soften: 0.0, halation: 0.0 }),
        film!("camcorder", "Camcorder 90", 100, Digital, "#34495e", "Washed out home-video look", {
            contrast: 0.88, saturation: 0.7, warmth: 0.05, tint: 0.05, fade: 0.1,
            shadows: [0.0, 0.02, 0.04], grain: 0.35, grain_size: 1.5, soften: 0.55, vignette: 0.2, halation: 0.0 }),
    ]
}

pub fn find(id: &str) -> Option<Film> {
    films().into_iter().find(|f| f.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn ids_and_names_are_unique() {
        let all = films();
        assert!(all.len() >= 20);
        let ids: HashSet<_> = all.iter().map(|f| f.id).collect();
        let names: HashSet<_> = all.iter().map(|f| f.name).collect();
        assert_eq!(ids.len(), all.len());
        assert_eq!(names.len(), all.len());
        for f in &all {
            assert!(f.id.chars().all(|c| c.is_ascii_alphanumeric()), "{}", f.id);
            assert!(f.color.len() == 7 && f.color.starts_with('#'), "{}", f.id);
        }
    }

    #[test]
    fn looks_stay_in_range() {
        for f in films() {
            let l = f.look;
            assert!((-1.0..=1.0).contains(&l.exposure), "{}", f.id);
            assert!((0.6..=1.6).contains(&l.contrast), "{}", f.id);
            assert!((0.0..=1.8).contains(&l.saturation), "{}", f.id);
            assert!((-1.0..=1.0).contains(&l.warmth) && (-1.0..=1.0).contains(&l.tint), "{}", f.id);
            assert!((0.0..=0.3).contains(&l.fade), "{}", f.id);
            for c in l.shadows.iter().chain(l.highlights.iter()) {
                assert!((-0.15..=0.15).contains(c), "{}", f.id);
            }
            for v in [l.grain, l.halation, l.vignette, l.soften, l.rolloff] {
                assert!((0.0..=1.0).contains(&v), "{}", f.id);
            }
            assert!((1.0..=3.0).contains(&l.grain_size), "{}", f.id);
            let is_mono = l.mono.iter().sum::<f32>() > 0.0;
            assert_eq!(is_mono, f.kind == Kind::Mono || f.id == "instantmono", "{}", f.id);
            if is_mono {
                assert!((l.mono.iter().sum::<f32>() - 1.0).abs() < 0.01, "{}", f.id);
            }
        }
    }

    #[test]
    fn finds_by_id() {
        assert_eq!(find("gold200").unwrap().name, "Gold 200");
        assert!(find("nope").is_none());
    }
}
