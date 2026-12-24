// Grain: a film camera. The viewfinder shows the chosen film stock live; the shutter takes
// a full-resolution photo, develops it with the same shader, stamps the date, adds a border
// and saves it to the gallery.
import { Camera, scaled, toJpeg, type CameraError } from "./camera";
import { api, previewSrc, type Film, type RollView, type Shot } from "./data";
import { Developer, centreCrop, type Crop, type Extras } from "./develop";
import { drawStamp, framed, rotated, stampText, type FrameStyle } from "./print";
import {
  FORMAT_LABEL,
  FRAME_LABEL,
  LEAK_LABEL,
  RATIOS,
  loadSettings,
  saveSettings,
  type Leak,
  type Ratio,
  type Settings,
} from "./settings";
import { askPermissions, inApp, kit, onMobile, permissions, platform, setupChrome } from "./native";
import { $, closeSheet, confirmSheet, h, openSheet, sheetOpen, toast } from "./ui";
import { askIfDue, noteGoodMoment } from "./review";
import { dateTime } from "./format";

// ---- State ------------------------------------------------------------------------

let films: Film[] = [];
const settings: Settings = loadSettings();
let view: RollView = { shots: [], roll: 1, framesLeft: 36, total: 0, dataDir: "" };
const video = $("video") as HTMLVideoElement;
const camera = new Camera(video);
type Screen = "camera" | "roll" | "photo" | "develop";
let screen: Screen = "camera";
let cameraState: "off" | "starting" | "on" | CameraError = "off";
let busy = false;
let turn = 0; // how the phone is held: 0 upright, 90 or -90 on its side
let previewSeed = Math.random();
let live: Developer | null = null;
let offscreen: Developer | null = null;
const grab = document.createElement("canvas");
const grabCtx = grab.getContext("2d")!;
let demo: HTMLImageElement | null = null; // browser-only stand-in for the camera

function film(id = settings.film): Film {
  return films.find((f) => f.id === id) ?? films[0];
}

function persist(): void {
  saveSettings(settings);
}

// ---- Film picker --------------------------------------------------------------------

function renderFilms(host: HTMLElement, selected: string, onPick: (f: Film) => void): void {
  host.replaceChildren(
    ...films.map((f) =>
      h(
        "button",
        {
          class: "can",
          role: "option",
          "aria-selected": f.id === selected ? "true" : "false",
          "aria-label": `${f.name}: ${f.blurb}`,
          onclick: () => {
            host.querySelectorAll(".can").forEach((c) => c.setAttribute("aria-selected", "false"));
            host.querySelector(`[data-id="${f.id}"]`)?.setAttribute("aria-selected", "true");
            onPick(f);
          },
          "data-id": f.id,
        },
        h("span", { class: "can-body", style: `background:${canGradient(f)}`, text: String(f.iso) }),
        h("span", { class: "can-name", text: f.name.replace(/ \d+T?$/, "") }),
      ),
    ),
  );
  requestAnimationFrame(() =>
    host.querySelector<HTMLElement>(`[data-id="${selected}"]`)?.scrollIntoView({ inline: "center", block: "nearest" }),
  );
}

function canGradient(f: Film): string {
  return `radial-gradient(circle at 35% 30%, ${shade(f.color, 0.35)}, ${f.color} 55%, ${shade(f.color, -0.45)} 100%)`;
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k)),
  );
  return `rgb(${ch.join(",")})`;
}

function showFilmInfo(): void {
  const f = film();
  $("film-name").textContent = f.name;
  $("film-blurb").textContent = f.blurb;
  renderLcd();
}

function renderLcd(): void {
  $("lcd-film").textContent = film().name.toUpperCase();
  const left = view.framesLeft === 0 ? 36 : view.framesLeft;
  $("lcd-count").textContent = `${String(left).padStart(2, "0")} LEFT`;
}

// ---- Quick options -------------------------------------------------------------------

const FRAMES: FrameStyle[] = ["none", "white", "instant", "film"];
const LEAKS: Leak[] = ["off", "random", "always"];
const RATIO_ORDER: Ratio[] = ["3:2", "4:3", "1:1"];
const SHORT_FRAME: Record<FrameStyle, string> = { none: "Border", white: "White border", instant: "Instant", film: "Film strip" };

function renderQuick(): void {
  const set = (id: string, text: string, on: boolean) => {
    const b = $(id);
    b.textContent = text;
    b.classList.toggle("on", on);
  };
  set("q-ratio", settings.ratio, false);
  set("q-date", "Date", settings.stamp.on);
  set("q-frame", SHORT_FRAME[settings.frame], settings.frame !== "none");
  set("q-leak", settings.leak === "off" ? "No leaks" : settings.leak === "random" ? "Some leaks" : "Leaks", settings.leak !== "off");
  set("q-timer", settings.timer ? `${settings.timer}s timer` : "Timer", settings.timer > 0);
  $("btn-flash").setAttribute("aria-pressed", String(settings.flash));
}

function cycle<T>(list: T[], v: T): T {
  return list[(list.indexOf(v) + 1) % list.length];
}

$("q-ratio").addEventListener("click", () => {
  settings.ratio = cycle(RATIO_ORDER, settings.ratio);
  persist();
  renderQuick();
  fitViewfinder();
});
$("q-date").addEventListener("click", () => {
  settings.stamp.on = !settings.stamp.on;
  persist();
  renderQuick();
  drawOverlay();
});
$("q-frame").addEventListener("click", () => {
  settings.frame = cycle(FRAMES, settings.frame);
  persist();
  renderQuick();
  toast(`${FRAME_LABEL[settings.frame]}: added when the photo is saved`, 1800);
});
$("q-leak").addEventListener("click", () => {
  settings.leak = cycle(LEAKS, settings.leak);
  persist();
  renderQuick();
  if (settings.leak === "random") toast("About half your shots get a light leak", 1800);
});
$("q-timer").addEventListener("click", () => {
  settings.timer = settings.timer === 0 ? 3 : settings.timer === 3 ? 10 : 0;
  persist();
  renderQuick();
});
$("btn-flash").addEventListener("click", () => {
  settings.flash = !settings.flash;
  persist();
  renderQuick();
  if (settings.flash && cameraState === "on" && !camera.torchSupported()) toast("This camera has no flash");
});

// ---- Viewfinder -----------------------------------------------------------------------

function boxAspect(): number {
  // The viewfinder is portrait; turning the phone makes the saved photo landscape.
  return 1 / RATIOS[settings.ratio];
}

function fitViewfinder(): void {
  const vf = $("viewfinder");
  const r = vf.getBoundingClientRect();
  const aw = r.width - 28;
  const ah = r.height - 8;
  if (aw <= 0 || ah <= 0) return;
  const a = boxAspect();
  let w = aw;
  let hh = w / a;
  if (hh > ah) {
    hh = ah;
    w = hh * a;
  }
  const box = $("vf-box");
  box.style.width = `${Math.round(w)}px`;
  box.style.height = `${Math.round(hh)}px`;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pw = Math.min(1080, Math.round(w * dpr));
  const ph = Math.round(pw / a);
  const gl = $("gl") as HTMLCanvasElement;
  const ov = $("overlay") as HTMLCanvasElement;
  gl.width = ov.width = pw;
  gl.height = ov.height = ph;
  drawOverlay();
}

function drawOverlay(): void {
  const ov = $("overlay") as HTMLCanvasElement;
  const ctx = ov.getContext("2d")!;
  ctx.clearRect(0, 0, ov.width, ov.height);
  if (!settings.stamp.on || !ov.width) return;
  stampOn(ctx, ov.width, ov.height, turn, new Date());
}

/** Draws the date where it will land on the upright photo, on a canvas the camera's way up. */
function stampOn(ctx: CanvasRenderingContext2D, w: number, hh: number, t: number, d: Date): void {
  const uw = t ? hh : w;
  const uh = t ? w : hh;
  ctx.save();
  ctx.translate(w / 2, hh / 2);
  ctx.rotate((t * Math.PI) / 180);
  ctx.translate(-uw / 2, -uh / 2);
  drawStamp(ctx, 0, 0, uw, uh, stampText(d, settings.stamp), settings.stamp.color);
  ctx.restore();
}

function leakFor(kind: Leak): number {
  if (kind === "always") return 0.55 + Math.random() * 0.3;
  if (kind === "random" && Math.random() < 0.45) return 0.35 + Math.random() * 0.4;
  return 0;
}

let lastDraw = 0;
function frameLoop(t: number): void {
  requestAnimationFrame(frameLoop);
  if (screen !== "camera" || document.hidden || !live) return;
  if (t - lastDraw < 33) return;
  const src: HTMLVideoElement | HTMLImageElement | null =
    demo ?? (cameraState === "on" && video.videoWidth > 0 ? video : null);
  if (!src) return;
  lastDraw = t;
  const gl = live.canvas;
  const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
  const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
  const crop = centreCrop(sw, sh, boxAspect());
  if (grab.width !== gl.width || grab.height !== gl.height) {
    grab.width = gl.width;
    grab.height = gl.height;
  }
  grabCtx.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, grab.width, grab.height);
  const extras: Extras = {
    leak: settings.leak === "always" ? 0.65 : 0,
    seed: previewSeed,
    grainBoost: settings.grain,
  };
  live.render(grab, grab.width, grab.height, { x: 0, y: 0, w: grab.width, h: grab.height }, film().look, extras,
    gl.width, gl.height, camera.front && !demo);
}

// ---- Camera ----------------------------------------------------------------------------

async function startCamera(): Promise<void> {
  if (demo || cameraState === "starting" || cameraState === "on") return;
  cameraState = "starting";
  try {
    if (onMobile) {
      let p = await permissions();
      if (p.camera !== "granted") p = await askPermissions(["camera"]);
      if (p.camera !== "granted") throw "denied" as CameraError;
    }
    await camera.start(settings.front);
    if (screen !== "camera" || document.hidden) {
      camera.stop();
      cameraState = "off";
      return;
    }
    cameraState = "on";
    $("cam-message").hidden = true;
    void kit("keep_awake", { on: true }).catch(() => {});
  } catch (e) {
    cameraState = (typeof e === "string" ? e : "failed") as CameraError;
    showCameraMessage(cameraState);
  }
}

function stopCamera(): void {
  camera.stop();
  if (cameraState === "on" || cameraState === "starting") cameraState = "off";
  void kit("keep_awake", { on: false }).catch(() => {});
}

function showCameraMessage(err: CameraError): void {
  const text: Record<CameraError, string> = {
    denied: "Grain needs the camera to take photos. Your photos stay on your phone.",
    missing: "No camera was found on this device. You can still develop photos from your gallery.",
    busy: "Another app is using the camera. Close it and try again.",
    failed: "The camera didn't start. Try again.",
  };
  $("cam-message-text").textContent = text[err];
  const btn = $("cam-message-btn");
  btn.textContent = err === "denied" ? "Allow camera" : err === "missing" ? "Develop a photo" : "Try again";
  btn.onclick = async () => {
    if (err === "missing") {
      pickPhoto();
      return;
    }
    if (err === "denied") {
      const p = await askPermissions(["camera"]).catch(() => null);
      if (p?.camera !== "granted") {
        await kit("open_settings", { which: "app" }).catch(() => {});
        return;
      }
    }
    cameraState = "off";
    await startCamera();
  };
  $("cam-message").hidden = false;
}

$("btn-flip").addEventListener("click", async () => {
  if (busy) return;
  settings.front = !settings.front;
  persist();
  stopCamera();
  await startCamera();
});

// ---- Orientation ---------------------------------------------------------------------------

window.addEventListener("devicemotion", (e) => {
  const g = e.accelerationIncludingGravity;
  if (!g || g.x === null || g.y === null) return;
  let roll = (Math.atan2(g.x!, g.y!) * 180) / Math.PI;
  if (platform === "ios") roll = -roll;
  let next = turn;
  if (roll > 60 && roll < 120) next = 90;
  else if (roll < -60 && roll > -120) next = -90;
  else if (Math.abs(roll) < 30) next = 0;
  if (next !== turn) {
    turn = next;
    document.documentElement.style.setProperty("--turn", `${turn}deg`);
    drawOverlay();
  }
});

// ---- Shutter ---------------------------------------------------------------------------------

let audio: AudioContext | null = null;

function playShutter(): void {
  if (!settings.sound) return;
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    const t0 = ctx.currentTime;
    const click = (at: number, dur: number, freq: number, gain: number) => {
      const len = Math.ceil(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = freq;
      bp.Q.value = 0.9;
      const g = ctx.createGain();
      g.gain.value = gain;
      src.connect(bp).connect(g).connect(ctx.destination);
      src.start(at);
    };
    click(t0, 0.035, 3800, 0.9);
    click(t0 + 0.075, 0.06, 1600, 0.7);
  } catch {
    /* no sound available */
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function countdown(secs: number): Promise<void> {
  const el = $("countdown");
  el.hidden = false;
  for (let s = secs; s > 0; s--) {
    el.textContent = String(s);
    await sleep(1000);
    if (screen !== "camera") break;
  }
  el.hidden = true;
}

function nextFrameNumber(): number {
  return view.framesLeft === 0 ? 1 : 37 - view.framesLeft;
}

interface DevelopJob {
  source: CanvasImageSource;
  width: number;
  height: number;
  crop: Crop;
  film: Film;
  extras: Extras;
  mirror: boolean;
  turn: number;
  stampDate: Date | null;
  frame: FrameStyle;
}

/** Runs the film shader over a full-size picture and prints it. */
function develop(job: DevelopJob): HTMLCanvasElement {
  offscreen ??= new Developer(document.createElement("canvas"), true);
  const dev = offscreen;
  let { source, width, height, crop } = job;
  // Pictures bigger than the GPU can take are scaled down first.
  const k = Math.min(1, dev.maxSize / Math.max(width, height));
  let tmp: HTMLCanvasElement | null = null;
  if (k < 1) {
    tmp = document.createElement("canvas");
    tmp.width = Math.round(width * k);
    tmp.height = Math.round(height * k);
    const ctx = tmp.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, tmp.width, tmp.height);
    source = tmp;
    crop = { x: crop.x * k, y: crop.y * k, w: crop.w * k, h: crop.h * k };
    width = tmp.width;
    height = tmp.height;
  }
  const limit = Math.min(dev.maxSize, 4096);
  const ko = Math.min(1, limit / Math.max(crop.w, crop.h));
  const ow = Math.round(crop.w * ko);
  const oh = Math.round(crop.h * ko);
  dev.render(source as TexImageSource, width, height, crop, job.film.look, job.extras, ow, oh, job.mirror);
  if (tmp) tmp.width = tmp.height = 0;
  const flat = document.createElement("canvas");
  flat.width = ow;
  flat.height = oh;
  flat.getContext("2d")!.drawImage(dev.canvas, 0, 0);
  const up = rotated(flat, -job.turn);
  if (up !== flat) flat.width = flat.height = 0;
  if (job.stampDate) {
    drawStamp(up.getContext("2d")!, 0, 0, up.width, up.height, stampText(job.stampDate, settings.stamp), settings.stamp.color);
  }
  const out = framed(up, job.frame, job.film.name, nextFrameNumber());
  if (out !== up) up.width = up.height = 0;
  return out;
}

async function saveDeveloped(c: HTMLCanvasElement, f: Film, takenMs: number, source: "camera" | "import"): Promise<void> {
  const [full, prev] = await Promise.all([toJpeg(c, 0.92), toJpeg(scaled(c, 1080), 0.85)]);
  c.width = c.height = 0;
  const { view: v, gallery } = await api.save(full, prev, { film: f.id, takenMs, source });
  view = v;
  renderLcd();
  renderLastThumb();
  noteGoodMoment();
  toast(gallery ? "Saved to your gallery in Grain" : "Saved to your roll", 2000);
}

async function shoot(): Promise<void> {
  if (busy) return;
  if (!demo && cameraState !== "on") {
    if (cameraState !== "starting") void startCamera();
    return;
  }
  busy = true;
  const shutter = $("shutter");
  shutter.classList.add("busy");
  try {
    if (settings.timer) await countdown(settings.timer);
    if (screen !== "camera") return;
    const useFlash = settings.flash && !demo && camera.torchSupported();
    if (useFlash) {
      await camera.setTorch(true);
      await sleep(350);
    }
    playShutter();
    navigator.vibrate?.(12);
    const fl = $("flash");
    fl.classList.remove("on");
    void fl.offsetWidth;
    fl.classList.add("on");
    const takenMs = Date.now();
    const t = turn;
    const f = film();
    let src: CanvasImageSource;
    let w: number;
    let hh: number;
    if (demo) {
      src = demo;
      w = demo.naturalWidth;
      hh = demo.naturalHeight;
    } else {
      const c = await camera.shoot();
      src = c;
      w = c.width;
      hh = c.height;
    }
    if (useFlash) void camera.setTorch(false);
    const out = develop({
      source: src,
      width: w,
      height: hh,
      crop: centreCrop(w, hh, boxAspect()),
      film: f,
      extras: { leak: leakFor(settings.leak), seed: Math.random(), grainBoost: settings.grain },
      mirror: camera.front && settings.mirrorFront && !demo,
      turn: t,
      stampDate: settings.stamp.on ? new Date(takenMs) : null,
      frame: settings.frame,
    });
    if (src instanceof HTMLCanvasElement) src.width = src.height = 0;
    await saveDeveloped(out, f, takenMs, "camera");
  } catch (e) {
    console.error(e);
    toast(`Not saved: ${e instanceof Error ? e.message : String(e)}`, 4000);
  } finally {
    busy = false;
    shutter.classList.remove("busy");
  }
}

$("shutter").addEventListener("click", () => void shoot());
document.addEventListener("keydown", (e) => {
  // Volume keys arrive as these on some phones; Enter/space for desktop testing.
  if (screen === "camera" && !sheetOpen() && (e.key === "AudioVolumeUp" || e.key === "AudioVolumeDown" || e.key === " ")) {
    e.preventDefault();
    void shoot();
  }
});

function renderLastThumb(): void {
  const img = $("last-thumb-img") as HTMLImageElement;
  const s = view.shots[0];
  if (!s) {
    img.hidden = true;
    return;
  }
  img.src = previewSrc(s);
  img.hidden = false;
}

// ---- Screens and the back button ----------------------------------------------------------

function show(next: Screen, push = true): void {
  if (next === screen) return;
  const was = screen;
  screen = next;
  for (const s of ["camera", "roll", "photo", "develop"] as Screen[]) $(`screen-${s}`).hidden = s !== next;
  if (push && next !== "camera") history.pushState({ screen: next }, "");
  if (next === "camera") {
    requestAnimationFrame(fitViewfinder);
    void startCamera();
  } else if (was === "camera") {
    stopCamera();
  }
  if (next === "roll") {
    renderRoll();
    askIfDue(12);
  }
}

function back(): void {
  if (history.state?.screen) history.back();
  else show("camera", false);
}

window.addEventListener("popstate", () => {
  if (sheetOpen()) {
    closeSheet(true);
    return;
  }
  const target = (history.state?.screen as Screen | undefined) ?? "camera";
  show(target, false);
});

$("last-thumb").addEventListener("click", () => show("roll"));
$("roll-back").addEventListener("click", back);
$("photo-back").addEventListener("click", back);
$("dev-back").addEventListener("click", back);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopCamera();
  else if (screen === "camera") void startCamera();
});

window.addEventListener("resize", () => {
  if (screen === "camera") fitViewfinder();
  if (screen === "develop") layoutDevelop();
});

// ---- Roll -----------------------------------------------------------------------------------

function renderRoll(): void {
  const left = view.framesLeft === 0 ? 36 : view.framesLeft;
  $("roll-sub").textContent = `Roll ${view.roll} · ${left} frames left · ${view.total} photo${view.total === 1 ? "" : "s"}`;
  const grid = $("roll-grid");
  grid.replaceChildren(
    ...view.shots.map((s) =>
      h(
        "button",
        { class: "cell", "aria-label": `${film(s.film)?.name ?? ""} photo, frame ${s.frame}`, onclick: () => openPhoto(s) },
        h("img", { src: previewSrc(s), alt: "", loading: "lazy" }),
        h("span", { class: "fno", text: String(s.frame) }),
      ),
    ),
  );
  $("roll-empty").hidden = view.shots.length > 0;
}

$("roll-menu").addEventListener("click", () => {
  openSheet(
    h("h2", { text: "Your roll" }),
    h(
      "button",
      {
        class: "menu-item",
        onclick: async () => {
          // confirmSheet reuses this sheet, so the back button still closes it.
          if (await confirmSheet("Start a new roll?", "The frame counter goes back to 36. Your photos stay where they are.", "New roll")) {
            view = await api.newRoll();
            renderRoll();
            renderLcd();
          }
        },
      },
      "Start a new roll",
      h("small", { text: "Reset the frame counter to 36" }),
    ),
    h(
      "button",
      { class: "menu-item", onclick: () => { closeSheet(); pickPhoto(); } },
      "Develop a photo from your gallery",
      h("small", { text: "Give any picture a film look" }),
    ),
  );
});

let openShot: Shot | null = null;

function openPhoto(s: Shot): void {
  openShot = s;
  const f = film(s.film);
  $("photo-film").textContent = f?.name ?? "Photo";
  const parts = [`Roll ${s.roll} · frame ${s.frame}`, dateTime(s.takenMs)];
  if (s.source === "import") parts.push("from gallery");
  $("photo-sub").textContent = parts.join(" · ");
  ($("photo-img") as HTMLImageElement).src = previewSrc(s);
  show("photo");
}

$("photo-share").addEventListener("click", async () => {
  if (!openShot) return;
  try {
    await api.share(openShot);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
  }
});

$("photo-delete").addEventListener("click", async () => {
  if (!openShot) return;
  const ok = await confirmSheet(
    "Remove from your roll?",
    "It comes off Grain's roll. The full-size photo stays in your phone's gallery.",
    "Remove",
    true,
  );
  if (!ok) return;
  view = await api.remove(openShot.id);
  openShot = null;
  renderLastThumb();
  renderLcd();
  back();
});

// ---- Develop a photo from the gallery ---------------------------------------------------------

interface DevState {
  img: HTMLImageElement;
  url: string;
  film: string;
  date: Date;
  stamp: boolean;
  frame: FrameStyle;
  leak: boolean;
  seed: number;
}
let dev: DevState | null = null;
let devGl: Developer | null = null;

function pickPhoto(): void {
  const input = $("file-input") as HTMLInputElement;
  input.value = "";
  input.click();
}

$("btn-import").addEventListener("click", pickPhoto);

$("file-input").addEventListener("change", async () => {
  const input = $("file-input") as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    toast("That file couldn't be opened as a photo");
    return;
  }
  if (dev) URL.revokeObjectURL(dev.url);
  dev = {
    img,
    url,
    film: settings.film,
    date: new Date(file.lastModified || Date.now()),
    stamp: settings.stamp.on,
    frame: settings.frame,
    leak: settings.leak === "always",
    seed: Math.random(),
  };
  renderFilms($("dev-films"), dev.film, (f) => {
    if (!dev) return;
    dev.film = f.id;
    renderDevelop();
  });
  show("develop");
  requestAnimationFrame(() => {
    layoutDevelop();
    renderDevelop();
  });
});

const devPreview = document.createElement("canvas");

function layoutDevelop(): void {
  if (!dev) return;
  const stage = $("dev-stage");
  const r = stage.getBoundingClientRect();
  const a = dev.img.naturalWidth / dev.img.naturalHeight;
  let w = r.width;
  let hh = w / a;
  if (hh > r.height) {
    hh = r.height;
    w = hh * a;
  }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  for (const id of ["dev-canvas", "dev-overlay"]) {
    const c = $(id) as HTMLCanvasElement;
    c.style.width = `${w}px`;
    c.style.height = `${hh}px`;
    c.style.left = `${(r.width - w) / 2}px`;
    c.style.top = `${(r.height - hh) / 2}px`;
    c.width = Math.min(1200, Math.round(w * dpr));
    c.height = Math.round(c.width / a);
  }
  devPreview.width = ($("dev-canvas") as HTMLCanvasElement).width;
  devPreview.height = ($("dev-canvas") as HTMLCanvasElement).height;
  devPreview.getContext("2d")!.drawImage(dev.img, 0, 0, devPreview.width, devPreview.height);
}

function renderDevelop(): void {
  if (!dev) return;
  const canvas = $("dev-canvas") as HTMLCanvasElement;
  if (!devGl) {
    try {
      devGl = new Developer(canvas);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      return;
    }
  }
  const f = film(dev.film);
  devGl.render(devPreview, devPreview.width, devPreview.height, { x: 0, y: 0, w: devPreview.width, h: devPreview.height },
    f.look, { leak: dev.leak ? 0.65 : 0, seed: dev.seed, grainBoost: settings.grain }, canvas.width, canvas.height);
  const ov = $("dev-overlay") as HTMLCanvasElement;
  const ctx = ov.getContext("2d")!;
  ctx.clearRect(0, 0, ov.width, ov.height);
  if (dev.stamp) drawStamp(ctx, 0, 0, ov.width, ov.height, stampText(dev.date, settings.stamp), settings.stamp.color);
  $("dev-film-name").textContent = f.name;
  $("dev-film-blurb").textContent = f.blurb;
  const set = (id: string, text: string, on: boolean) => {
    $(id).textContent = text;
    $(id).classList.toggle("on", on);
  };
  set("d-date", "Date", dev.stamp);
  set("d-frame", FRAME_LABEL[dev.frame], dev.frame !== "none");
  set("d-leak", dev.leak ? "Light leak" : "No leak", dev.leak);
  $("d-frame").textContent = SHORT_FRAME[dev.frame];
}

$("d-date").addEventListener("click", () => {
  if (!dev) return;
  dev.stamp = !dev.stamp;
  renderDevelop();
});
$("d-frame").addEventListener("click", () => {
  if (!dev) return;
  dev.frame = cycle(FRAMES, dev.frame);
  renderDevelop();
  toast(`${FRAME_LABEL[dev.frame]}: added when you save`, 1600);
});
$("d-leak").addEventListener("click", () => {
  if (!dev) return;
  dev.leak = !dev.leak;
  if (dev.leak) dev.seed = Math.random();
  renderDevelop();
});

$("dev-save").addEventListener("click", async () => {
  if (!dev || busy) return;
  busy = true;
  $("working").hidden = false;
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
  try {
    const d = dev;
    const f = film(d.film);
    const w = d.img.naturalWidth;
    const hh = d.img.naturalHeight;
    const out = develop({
      source: d.img,
      width: w,
      height: hh,
      crop: { x: 0, y: 0, w, h: hh },
      film: f,
      extras: { leak: d.leak ? 0.65 : 0, seed: d.seed, grainBoost: settings.grain },
      mirror: false,
      turn: 0,
      stampDate: d.stamp ? d.date : null,
      frame: d.frame,
    });
    await saveDeveloped(out, f, Date.now(), "import");
    URL.revokeObjectURL(d.url);
    dev = null;
    back();
  } catch (e) {
    console.error(e);
    toast(`Not saved: ${e instanceof Error ? e.message : String(e)}`, 4000);
  } finally {
    busy = false;
    $("working").hidden = true;
  }
});

// ---- Settings ----------------------------------------------------------------------------------

function seg<T extends string | number>(options: [T, string][], value: T, onPick: (v: T) => void): HTMLElement {
  const wrap = h("div", { class: "seg" });
  const draw = (v: T) =>
    wrap.replaceChildren(
      ...options.map(([val, label]) =>
        h("button", {
          "aria-pressed": String(val === v),
          text: label,
          onclick: () => {
            onPick(val);
            draw(val);
          },
        }),
      ),
    );
  draw(value);
  return wrap;
}

function toggle(label: string, sub: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const sw = h("button", { class: "switch", role: "switch", "aria-checked": String(value), "aria-label": label });
  sw.addEventListener("click", () => {
    const v = sw.getAttribute("aria-checked") !== "true";
    sw.setAttribute("aria-checked", String(v));
    onChange(v);
  });
  return h("div", { class: "toggle-row" }, h("span", {}, label, h("small", { text: sub })), sw);
}

function openSettings(): void {
  const changed = () => {
    persist();
    renderQuick();
    drawOverlay();
  };
  const grain = h("input", { type: "range", min: "0", max: "1", step: "0.05", "aria-label": "Extra grain" }) as HTMLInputElement;
  grain.value = String(settings.grain);
  grain.addEventListener("input", () => {
    settings.grain = Number(grain.value);
    persist();
  });
  openSheet(
    h("h2", { text: "Camera settings" }),
    h("div", { class: "group", text: "DATE STAMP" }),
    toggle("Print the date", "The orange stamp in the corner", settings.stamp.on, (v) => {
      settings.stamp.on = v;
      changed();
    }),
    toggle("Retro year", "Print the year as '98", settings.stamp.retro, (v) => {
      settings.stamp.retro = v;
      changed();
    }),
    h("div", { class: "group", text: "DATE ORDER" }),
    seg<"ymd" | "dmy" | "mdy">([["ymd", FORMAT_LABEL.ymd], ["dmy", FORMAT_LABEL.dmy], ["mdy", FORMAT_LABEL.mdy]], settings.stamp.format, (v) => {
      settings.stamp.format = v;
      changed();
    }),
    h("div", { class: "group", text: "STAMP COLOUR" }),
    seg<"orange" | "red" | "yellow">([["orange", "Orange"], ["red", "Red"], ["yellow", "Yellow"]], settings.stamp.color, (v) => {
      settings.stamp.color = v;
      changed();
    }),
    h("div", { class: "group", text: "BORDER" }),
    seg<FrameStyle>(FRAMES.map((f) => [f, FRAME_LABEL[f]] as [FrameStyle, string]), settings.frame, (v) => {
      settings.frame = v;
      changed();
    }),
    h("div", { class: "group", text: "LIGHT LEAKS" }),
    seg<Leak>(LEAKS.map((l) => [l, LEAK_LABEL[l]] as [Leak, string]), settings.leak, (v) => {
      settings.leak = v;
      changed();
    }),
    h("div", { class: "group", text: "EXTRA GRAIN" }),
    grain,
    h("div", { class: "group", text: "SELF-TIMER" }),
    seg<number>([[0, "Off"], [3, "3 s"], [10, "10 s"]], settings.timer, (v) => {
      settings.timer = v as 0 | 3 | 10;
      changed();
    }),
    h("div", { class: "group", text: "CAMERA" }),
    toggle("Shutter sound", "A soft film-camera click", settings.sound, (v) => {
      settings.sound = v;
      changed();
    }),
    toggle("Mirror selfies", "Save front-camera photos as you see them", settings.mirrorFront, (v) => {
      settings.mirrorFront = v;
      changed();
    }),
    h(
      "div",
      { class: "about" },
      "Grain 1.0 · No account, no subscription. Your photos stay on your phone. Privacy policy: anuragstpl.github.io/grain/privacy",
    ),
  );
}

$("btn-settings").addEventListener("click", openSettings);

// ---- Start -------------------------------------------------------------------------------------

async function main(): Promise<void> {
  await setupChrome("#0e0d0c");
  films = await api.films();
  if (!films.some((f) => f.id === settings.film)) settings.film = films[0].id;
  try {
    view = await api.roll();
  } catch (e) {
    console.warn("roll", e);
  }
  try {
    live = new Developer($("gl") as HTMLCanvasElement);
  } catch (e) {
    toast("This phone's graphics can't run the film preview.", 5000);
    console.error(e);
  }
  renderFilms($("films"), settings.film, (f) => {
    settings.film = f.id;
    persist();
    showFilmInfo();
  });
  renderQuick();
  showFilmInfo();
  renderLastThumb();
  const params = new URLSearchParams(location.search);
  const demoSrc = params.get("demo");
  if (!inApp && demoSrc) {
    demo = new Image();
    demo.src = demoSrc;
    await demo.decode().catch(() => (demo = null));
  }
  if (params.get("film")) {
    settings.film = params.get("film")!;
    renderFilms($("films"), settings.film, (f) => {
      settings.film = f.id;
      persist();
      showFilmInfo();
    });
    showFilmInfo();
  }
  requestAnimationFrame(fitViewfinder);
  requestAnimationFrame(frameLoop);
  void startCamera();
  // Keep the date stamp in the viewfinder current.
  setInterval(drawOverlay, 30_000);
}

void main();
