import assert from "node:assert/strict";
import {
  adjustGridBpm,
  buildBarWarpGridClient,
  buildConstantGridClient,
  cycleBarPhase,
  moveWarpMarker,
  nudgeGridPhase,
  scaleGridTempo,
  setDownbeatAtTime,
  warpNearestDownbeatToTime,
} from "./gridMath.ts";

// 1. Bar-warp grid with tempo drift across 3 measured bars (128 -> 120 -> 132 BPM)
const d0 = 0.25;
const d1 = d0 + (60 * 4) / 128; // 2.125s
const d2 = d1 + (60 * 4) / 120; // 4.125s
const d3 = d2 + (60 * 4) / 132; // 5.943s
const warp = buildBarWarpGridClient({
  downbeatTimes: [d0, d1, d2, d3],
  duration: 6.5,
  beats_per_bar: 4,
  unit: 44100,
});

assert.equal(warp.mode, "warp");
assert.equal(warp.warp_markers.length, 4);
for (const m of warp.warp_markers) {
  assert.equal(m.bar, 1, "Every warp marker MUST fall on downbeat bar=1");
}
for (const b of warp.beats) {
  assert.equal(b.is_warp_marker, b.bar === 1, "is_warp_marker iff bar === 1");
}
assert.ok(Math.abs(warp.warp_markers[0].bpm - 128) < 0.05);
assert.ok(Math.abs(warp.warp_markers[1].bpm - 120) < 0.05);
assert.ok(Math.abs(warp.warp_markers[2].bpm - 132) < 0.05);
assert.ok(
  Math.abs(warp.bpm - 128) < 0.05,
  `median of [128, 120, 132] should be 128, got ${warp.bpm}`,
);

// Tail forward-fill adds a 5th downbeat bar marker when duration extends past d3 + lastBar
const extended = buildBarWarpGridClient({
  downbeatTimes: [d0, d1, d2, d3],
  duration: 8.5,
  beats_per_bar: 4,
  unit: 44100,
});
assert.equal(extended.warp_markers.length, 5);
assert.ok(extended.warp_markers.every((m) => m.bar === 1));

// 2. Dragging bar 2 downbeat warps bar 1 & bar 2 while anchoring bar 0 & bar 3
const moved = moveWarpMarker(warp, 6.5, 1, d1 + 0.1);
assert.ok(
  Math.abs(moved.warp_markers[0].time - warp.warp_markers[0].time) < 0.001,
);
assert.ok(Math.abs(moved.warp_markers[1].time - (d1 + 0.1)) < 0.001);
assert.ok(
  Math.abs(moved.warp_markers[2].time - warp.warp_markers[2].time) < 0.001,
);
assert.ok(moved.warp_markers[0].bpm < 128);
assert.ok(moved.warp_markers[1].bpm > 120);

// 3. Scale 0.5x & 2x preserve downbeat-only warp markers measured every bar
const halved = scaleGridTempo(warp, 6.5, 0.5);
assert.ok(halved.bpm < warp.bpm * 0.6);
assert.ok(halved.warp_markers.every((m) => m.bar === 1));

const doubled = scaleGridTempo(warp, 6.5, 2);
assert.ok(doubled.bpm > warp.bpm * 1.8);
assert.ok(doubled.warp_markers.every((m) => m.bar === 1));

// 4. Global phase slip, warp nearest downbeat, Set Beat 1, Cycle Bar, Adjust BPM
const nudged = nudgeGridPhase(warp, 6.5, 10);
assert.ok(
  Math.abs(nudged.warp_markers[0].time - (warp.warp_markers[0].time + 0.01)) <
    0.001,
);

const warpedNear = warpNearestDownbeatToTime(warp, 6.5, d2 - 0.05);
assert.ok(Math.abs(warpedNear.warp_markers[2].time - (d2 - 0.05)) < 0.001);

const beat1Set = setDownbeatAtTime(warp, 6.5, d0 + 0.46875, true);
assert.ok(beat1Set.warp_markers.every((m) => m.bar === 1));

const cycled = cycleBarPhase(warp, 6.5, 1);
assert.ok(cycled.warp_markers.every((m) => m.bar === 1));

const adjBpm = adjustGridBpm(warp, 6.5, 125, d1);
assert.ok(
  Math.abs(adjBpm.bpm - 125) < 0.1,
  `expected ~125 BPM, got ${adjBpm.bpm}`,
);

// 5. Constant grid also guarantees Beat 0 is downbeat bar=1 with warp markers every bar
const constant = buildConstantGridClient({
  duration: 10,
  bpm: 125,
  phase: 0.1,
  beats_per_bar: 4,
  downbeat_offset: 2,
  unit: 44100,
});
assert.equal(constant.beats[0].bar, 1);
assert.equal(constant.beats[0].is_warp_marker, true);
assert.ok(constant.warp_markers.every((m) => m.bar === 1));
assert.equal(
  constant.warp_markers.length,
  constant.beats.filter((b) => b.bar === 1).length,
);

console.log("All bar-warp & beatgrid invariant tests passed!");
