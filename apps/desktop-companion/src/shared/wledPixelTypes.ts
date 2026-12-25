/** WLED live frames contain the actual reported RGB values, in strip order. */
export interface WledPixelFrame {
  status: "live" | "connecting" | "offline" | "disabled";
  pixels: number[];
  /** Number of RGB triples in this frame, not an inferred pixel count. */
  count: number;
  /** WLED's separate overall brightness and power state, if received. */
  on?: boolean;
  brightness?: number;
  /** Actual device count for identifying downsampled previews. */
  deviceCount?: number;
}
