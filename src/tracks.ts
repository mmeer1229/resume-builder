import { TRACKS, type Track } from "./schema.js";

export { TRACKS };

const HEADLINES: Record<Track, string> = {
  "dev-mgr": "Software Developer & Manager",
  "it-mgr": "IT Manager",
  consulting: "Software Consultant",
};

export const headlineFor = (track: Track): string => HEADLINES[track];
