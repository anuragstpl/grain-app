// The camera's settings, kept on the phone.
import type { DateFormat, FrameStyle, StampOptions } from "./print";

export type Ratio = "3:2" | "4:3" | "1:1";
export type Leak = "off" | "random" | "always";

export interface Settings {
  film: string;
  ratio: Ratio;
  stamp: StampOptions;
  frame: FrameStyle;
  leak: Leak;
  /** Extra grain on top of each stock's own, 0..1. */
  grain: number;
  timer: 0 | 3 | 10;
  sound: boolean;
  flash: boolean;
  front: boolean;
  /** Save front-camera photos as seen in the viewfinder. */
  mirrorFront: boolean;
}

const KEY = "grain.settings.v1";

export const DEFAULTS: Settings = {
  film: "gold200",
  ratio: "3:2",
  stamp: { on: true, format: "ymd", retro: false, color: "orange" },
  frame: "none",
  leak: "random",
  grain: 0,
  timer: 0,
  sound: true,
  flash: false,
  front: false,
  mirrorFront: true,
};

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    return { ...DEFAULTS, ...raw, stamp: { ...DEFAULTS.stamp, ...(raw.stamp ?? {}) } };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: settings last for this session only */
  }
}

export const RATIOS: Record<Ratio, number> = { "3:2": 3 / 2, "4:3": 4 / 3, "1:1": 1 };
export const FRAME_LABEL: Record<FrameStyle, string> = {
  none: "No border",
  white: "White border",
  instant: "Instant print",
  film: "Film strip",
};
export const LEAK_LABEL: Record<Leak, string> = { off: "No leaks", random: "Random leaks", always: "Always leak" };
export const FORMAT_LABEL: Record<DateFormat, string> = { ymd: "'26 12 24", dmy: "24 12 '26", mdy: "12 24 '26" };
