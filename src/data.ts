// Films and the roll: Rust commands in the app, an in-memory stand-in in the browser.
import { call, callRaw, fileSrc, inApp, kit, onMobile, askPermissions, platform } from "./native";
import { fileName, newId, tzNow } from "./format";
import type { Look } from "./develop";

export interface Film {
  id: string;
  name: string;
  iso: number;
  kind: "color" | "slide" | "mono" | "instant" | "digital";
  blurb: string;
  color: string;
  look: Look;
}

export interface Shot {
  id: string;
  film: string;
  takenMs: number;
  preview: string;
  uri: string | null;
  width: number;
  height: number;
  source: "camera" | "import";
  roll: number;
  frame: number;
}

export interface RollView {
  shots: Shot[];
  roll: number;
  framesLeft: number;
  total: number;
  dataDir: string;
}

interface Written {
  path: string;
  rel: string;
  width: number;
  height: number;
}

// Browser stand-in, for designing the screens with `npm run dev`.
const mem: { shots: Shot[]; roll: number; used: number } = { shots: [], roll: 1, used: 0 };
function memView(): RollView {
  return {
    shots: [...mem.shots].reverse(),
    roll: mem.roll,
    framesLeft: 36 - mem.used,
    total: mem.shots.length,
    dataDir: "",
  };
}

let dataDir = "";

/** URL of a shot's preview image. */
export function previewSrc(s: Shot): string {
  return inApp ? fileSrc(`${dataDir}/${s.preview}`) : s.preview;
}

export const api = {
  async films(): Promise<Film[]> {
    if (inApp) return await call<Film[]>("films");
    return (await import("./fake-films.json")).default as Film[];
  },

  async roll(): Promise<RollView> {
    if (!inApp) return memView();
    const v = await call<RollView>("roll");
    dataDir = v.dataDir;
    return v;
  },

  /**
   * Saves a developed photo: EXIF tags, the full-size copy in the gallery, and the
   * preview for the Roll screen. Returns the updated roll and whether the gallery has it.
   */
  async save(
    full: Blob,
    preview: Blob,
    meta: { film: string; takenMs: number; source: "camera" | "import" },
  ): Promise<{ view: RollView; gallery: boolean }> {
    const id = newId();
    if (!inApp) {
      const used = mem.used >= 36 ? 0 : mem.used;
      if (mem.used >= 36) mem.roll++;
      mem.used = used + 1;
      mem.shots.push({
        id,
        film: meta.film,
        takenMs: meta.takenMs,
        preview: URL.createObjectURL(preview),
        uri: null,
        width: 0,
        height: 0,
        source: meta.source,
        roll: mem.roll,
        frame: mem.used,
      });
      return { view: memView(), gallery: false };
    }
    const exif = encodeURIComponent(JSON.stringify({ takenMs: meta.takenMs, tzOffsetMin: tzNow(), film: meta.film }));
    const write = async (kind: string, blob: Blob) =>
      callRaw<Written>("photo_file", new Uint8Array(await blob.arrayBuffer()), {
        "x-kind": kind,
        "x-id": id,
        "x-meta": exif,
      });
    try {
      const f = await write("full", full);
      await write("preview", preview);
      let uri: string | null = null;
      if (onMobile) uri = await toGallery(f.path, fileName(meta.takenMs), meta.takenMs);
      const view = await call<RollView>("shot_commit", {
        shot: { id, film: meta.film, takenMs: meta.takenMs, width: f.width, height: f.height, source: meta.source, uri },
      });
      dataDir = view.dataDir;
      return { view, gallery: !!uri };
    } catch (e) {
      await call("shot_discard", { id }).catch(() => {});
      throw e;
    }
  },

  async remove(id: string): Promise<RollView> {
    if (!inApp) {
      mem.shots = mem.shots.filter((s) => s.id !== id);
      return memView();
    }
    return await call<RollView>("shot_delete", { id });
  },

  async newRoll(): Promise<RollView> {
    if (!inApp) {
      if (mem.used > 0) {
        mem.roll++;
        mem.used = 0;
      }
      return memView();
    }
    return await call<RollView>("new_roll");
  },

  async share(s: Shot): Promise<void> {
    if (!onMobile) throw new Error("Sharing works in the app on your phone.");
    if (platform === "android" && s.uri?.startsWith("content://")) {
      await kit("share_files", { paths: [], uris: [s.uri], mime: "image/jpeg", title: "Share photo" });
      return;
    }
    const path = await call<string>("share_preview", { id: s.id });
    await kit("share_files", { paths: [path], uris: [], mime: "image/jpeg", title: "Share photo" });
  },
};

async function toGallery(path: string, name: string, takenMs: number): Promise<string> {
  const args = { path, album: "Grain", name, takenMs };
  try {
    return (await kit<{ uri: string }>("save_to_gallery", args)).uri;
  } catch (e) {
    if (String(e).includes("storage")) {
      // Android 8 and 9 need permission to write to DCIM.
      const p = await askPermissions(["storage"]);
      if (p.storage === "granted") return (await kit<{ uri: string }>("save_to_gallery", args)).uri;
      throw new Error("Grain needs storage access to save photos to your gallery.");
    }
    if (String(e).includes("photos")) throw new Error("Allow Grain to add photos in Settings to save to Photos.");
    throw e;
  }
}
