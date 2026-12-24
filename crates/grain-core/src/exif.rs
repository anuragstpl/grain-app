//! Writes standard EXIF tags into a developed photo: when it was taken, and which film
//! stock developed it (as the camera "model", so gallery apps show "Grain Gold 200").
//! No location is ever written: Grain does not use it.

use crate::time::{civil, Civil};

#[derive(Debug, Clone, Default)]
pub struct ExifMeta {
    /// When the photo was taken, Unix epoch milliseconds.
    pub taken_ms: i64,
    /// The phone's offset from UTC at that moment, in minutes (India: 330).
    pub tz_offset_min: i32,
    /// The film stock's name, written as the camera model.
    pub film: Option<String>,
    /// ImageDescription.
    pub description: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum JpegError {
    NotJpeg,
    Truncated,
    TooLarge,
}

impl std::fmt::Display for JpegError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            JpegError::NotJpeg => write!(f, "not a JPEG image"),
            JpegError::Truncated => write!(f, "the JPEG image is cut short"),
            JpegError::TooLarge => write!(f, "the EXIF block is too large"),
        }
    }
}

impl std::error::Error for JpegError {}

// TIFF field types.
const ASCII: u16 = 2;
const SHORT: u16 = 3;
const LONG: u16 = 4;
const UNDEFINED: u16 = 7;

struct Entry {
    tag: u16,
    kind: u16,
    count: u32,
    data: Vec<u8>, // little-endian value bytes
}

fn ascii(tag: u16, s: &str) -> Entry {
    let mut data = s.as_bytes().to_vec();
    data.push(0);
    Entry { tag, kind: ASCII, count: data.len() as u32, data }
}

fn short(tag: u16, v: u16) -> Entry {
    Entry { tag, kind: SHORT, count: 1, data: v.to_le_bytes().to_vec() }
}

fn long(tag: u16, v: u32) -> Entry {
    Entry { tag, kind: LONG, count: 1, data: v.to_le_bytes().to_vec() }
}

fn bytes(tag: u16, kind: u16, v: &[u8]) -> Entry {
    Entry { tag, kind, count: v.len() as u32, data: v.to_vec() }
}



fn ifd_size(entries: &[Entry]) -> usize {
    let data: usize = entries.iter().filter(|e| e.data.len() > 4).map(|e| (e.data.len() + 1) & !1).sum();
    2 + entries.len() * 12 + 4 + data
}

/// Serialises one IFD at `offset` (relative to the TIFF header); `next` is the next IFD's offset or 0.
fn write_ifd(out: &mut Vec<u8>, offset: usize, entries: &mut [Entry], next: u32) {
    entries.sort_by_key(|e| e.tag);
    debug_assert_eq!(out.len(), offset);
    let mut data_at = offset + 2 + entries.len() * 12 + 4;
    let mut data_area = Vec::new();
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    for e in entries.iter() {
        out.extend_from_slice(&e.tag.to_le_bytes());
        out.extend_from_slice(&e.kind.to_le_bytes());
        out.extend_from_slice(&e.count.to_le_bytes());
        if e.data.len() <= 4 {
            let mut v = e.data.clone();
            v.resize(4, 0);
            out.extend_from_slice(&v);
        } else {
            out.extend_from_slice(&(data_at as u32).to_le_bytes());
            data_area.extend_from_slice(&e.data);
            if e.data.len() % 2 == 1 {
                data_area.push(0);
            }
            data_at += (e.data.len() + 1) & !1;
        }
    }
    out.extend_from_slice(&next.to_le_bytes());
    out.extend_from_slice(&data_area);
}

fn exif_datetime(c: &Civil) -> String {
    format!("{:04}:{:02}:{:02} {:02}:{:02}:{:02}", c.year, c.month, c.day, c.hour, c.minute, c.second)
}

/// The TIFF block (everything after "Exif\0\0") for these tags.
pub fn build_tiff(meta: &ExifMeta) -> Vec<u8> {
    let local = civil(meta.taken_ms + meta.tz_offset_min as i64 * 60_000);
    let stamp = exif_datetime(&local);
    let off = meta.tz_offset_min;
    let offset_str = format!("{}{:02}:{:02}", if off < 0 { '-' } else { '+' }, off.abs() / 60, off.abs() % 60);

    let mut ifd0 = vec![
        ascii(0x010F, "Grain"),
        short(0x0112, 1), // orientation: pixels are already upright
        ascii(0x0131, "Grain"),
        ascii(0x0132, &stamp),
        long(0x8769, 0), // Exif IFD pointer, patched below
    ];
    if let Some(d) = meta.description.as_deref().filter(|d| !d.trim().is_empty()) {
        ifd0.push(ascii(0x010E, d.trim()));
    }
    if let Some(f) = meta.film.as_deref().filter(|f| !f.trim().is_empty()) {
        ifd0.push(ascii(0x0110, f.trim()));
    }
    // TIFF wants the IFD sorted by tag.
    ifd0.sort_by_key(|e| e.tag);

    let mut exif = vec![
        bytes(0x9000, UNDEFINED, b"0232"),
        ascii(0x9003, &stamp),
        ascii(0x9004, &stamp),
        ascii(0x9010, &offset_str),
        ascii(0x9011, &offset_str),
        short(0xA001, 1), // sRGB
    ];

    // Lay the two IFDs out one after another, then point IFD0 at the Exif one.
    let ifd0_at = 8usize;
    let exif_at = ifd0_at + ifd_size(&ifd0);
    for e in ifd0.iter_mut() {
        if e.tag == 0x8769 {
            e.data = (exif_at as u32).to_le_bytes().to_vec();
        }
    }

    let mut out = Vec::with_capacity(exif_at + ifd_size(&exif));
    out.extend_from_slice(b"II");
    out.extend_from_slice(&42u16.to_le_bytes());
    out.extend_from_slice(&(ifd0_at as u32).to_le_bytes());
    write_ifd(&mut out, ifd0_at, &mut ifd0, 0);
    write_ifd(&mut out, exif_at, &mut exif, 0);
    out
}

/// Returns the JPEG with its EXIF block replaced by one holding `meta`.
/// Everything else (pixels, other metadata) is copied unchanged.
pub fn add_exif(jpeg: &[u8], meta: &ExifMeta) -> Result<Vec<u8>, JpegError> {
    if jpeg.len() < 4 || jpeg[0] != 0xFF || jpeg[1] != 0xD8 {
        return Err(JpegError::NotJpeg);
    }
    let tiff = build_tiff(meta);
    let seg_len = 2 + 6 + tiff.len();
    if seg_len > 0xFFFF {
        return Err(JpegError::TooLarge);
    }
    let mut app1 = Vec::with_capacity(seg_len + 2);
    app1.extend_from_slice(&[0xFF, 0xE1]);
    app1.extend_from_slice(&(seg_len as u16).to_be_bytes());
    app1.extend_from_slice(b"Exif\0\0");
    app1.extend_from_slice(&tiff);

    let mut out = Vec::with_capacity(jpeg.len() + app1.len());
    out.extend_from_slice(&jpeg[..2]);
    let mut i = 2;
    let mut inserted = false;
    loop {
        // Skip fill bytes before a marker.
        while i < jpeg.len() && jpeg[i] == 0xFF && i + 1 < jpeg.len() && jpeg[i + 1] == 0xFF {
            i += 1;
        }
        if i + 4 > jpeg.len() || jpeg[i] != 0xFF {
            return Err(JpegError::Truncated);
        }
        let marker = jpeg[i + 1];
        if marker == 0xDA || marker == 0xD9 {
            // Start of scan (or an empty image): the rest is image data.
            if !inserted {
                out.extend_from_slice(&app1);
            }
            out.extend_from_slice(&jpeg[i..]);
            return Ok(out);
        }
        let len = u16::from_be_bytes([jpeg[i + 2], jpeg[i + 3]]) as usize;
        if len < 2 || i + 2 + len > jpeg.len() {
            return Err(JpegError::Truncated);
        }
        let seg = &jpeg[i..i + 2 + len];
        let is_exif = marker == 0xE1 && seg.len() >= 10 && &seg[4..10] == b"Exif\0\0";
        let is_jfif = marker == 0xE0;
        if !inserted && !is_jfif {
            out.extend_from_slice(&app1);
            inserted = true;
        }
        if !is_exif {
            out.extend_from_slice(seg);
        }
        if is_jfif && !inserted {
            out.extend_from_slice(&app1);
            inserted = true;
        }
        i += 2 + len;
    }
}

/// Width and height from the JPEG's frame header.
pub fn jpeg_size(jpeg: &[u8]) -> Option<(u32, u32)> {
    if jpeg.len() < 4 || jpeg[0] != 0xFF || jpeg[1] != 0xD8 {
        return None;
    }
    let mut i = 2;
    while i + 9 < jpeg.len() {
        if jpeg[i] != 0xFF {
            return None;
        }
        let marker = jpeg[i + 1];
        if marker == 0xFF {
            i += 1;
            continue;
        }
        let len = u16::from_be_bytes([jpeg[i + 2], jpeg[i + 3]]) as usize;
        let is_sof = (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC);
        if is_sof {
            let h = u16::from_be_bytes([jpeg[i + 5], jpeg[i + 6]]) as u32;
            let w = u16::from_be_bytes([jpeg[i + 7], jpeg[i + 8]]) as u32;
            return Some((w, h));
        }
        if marker == 0xDA {
            return None;
        }
        i += 2 + len;
    }
    None
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A real 8x8 baseline JPEG (grey) with a JFIF header, like canvas.toBlob makes.
    pub fn tiny_jpeg() -> Vec<u8> {
        include_bytes!("../tests/fixtures/tiny.jpg").to_vec()
    }

    fn sample() -> ExifMeta {
        ExifMeta {
            taken_ms: 1_797_609_120_000, // 2026-12-18 15:52:00 UTC = 21:22 IST
            tz_offset_min: 330,
            film: Some("Gold 200".into()),
            description: Some("Developed with Grain".into()),
        }
    }

    #[test]
    fn size_from_header() {
        assert_eq!(jpeg_size(&tiny_jpeg()), Some((8, 8)));
    }

    #[test]
    fn writes_time_and_film() {
        let out = add_exif(&tiny_jpeg(), &sample()).unwrap();
        assert_eq!(jpeg_size(&out), Some((8, 8)));
        // The image data is untouched: the file still ends with the same scan.
        assert!(out.ends_with(&tiny_jpeg()[tiny_jpeg().len() - 20..]));

        let exif = exif::Reader::new().read_from_container(&mut std::io::Cursor::new(&out)).unwrap();
        let get = |tag| exif.get_field(tag, exif::In::PRIMARY).unwrap().display_value().to_string();
        assert_eq!(get(exif::Tag::DateTimeOriginal), "2026-12-18 21:22:00");
        assert_eq!(get(exif::Tag::OffsetTimeOriginal), "\"+05:30\"");
        assert_eq!(get(exif::Tag::Software), "\"Grain\"");
        assert_eq!(get(exif::Tag::Make), "\"Grain\"");
        assert_eq!(get(exif::Tag::Model), "\"Gold 200\"");
        assert!(exif.get_field(exif::Tag::GPSLatitude, exif::In::PRIMARY).is_none());
    }

    #[test]
    fn replaces_old_exif() {
        let first = add_exif(&tiny_jpeg(), &sample()).unwrap();
        let meta = ExifMeta { film: Some("Mono 100".into()), description: None, ..sample() };
        let second = add_exif(&first, &meta).unwrap();
        assert_eq!(second.windows(6).filter(|w| w == b"Exif\0\0").count(), 1);
        let exif = exif::Reader::new().read_from_container(&mut std::io::Cursor::new(&second)).unwrap();
        let model = exif.get_field(exif::Tag::Model, exif::In::PRIMARY).unwrap().display_value().to_string();
        assert_eq!(model, "\"Mono 100\"");
    }

    #[test]
    fn rejects_non_jpeg() {
        assert_eq!(add_exif(b"\x89PNG\r\n", &sample()), Err(JpegError::NotJpeg));
        assert_eq!(add_exif(&tiny_jpeg()[..30], &sample()), Err(JpegError::Truncated));
    }
}
