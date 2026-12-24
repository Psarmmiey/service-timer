import { describe, expect, it } from "vitest";
import { ago, dismissStopped, isMonitorSettings, routeOf, stoppedFeeds, track, vmixInputFor, wallColumns, warningFor, type FeedReport, type FeedStatus, type MonitorStatus, type Tracking } from "./monitor";
import type { ArrangedInput } from "./vmix";

const LYRICS = "MSI (EasyWorship - Live)";
const T0 = 1_700_000_000_000;

function report(lastFrameAt: number | undefined, extra: { connected?: boolean; unchangedSince?: number } = {}): FeedReport {
  return { found: [LYRICS], feeds: { [LYRICS]: { connected: true, missedLastMinute: 0, lastFrameAt, ...extra } } };
}

/** Send a report every second; frame says when the last picture arrived. */
function play(from: number, to: number, frame: (now: number) => number | undefined, connected = true, start: Tracking = { feeds: {} }): Tracking {
  let tracking = start;
  for (let now = from; now <= to; now += 1000) tracking = track(tracking, report(frame(now), { connected }), [LYRICS], now);
  return tracking;
}
const health = (tracking: Tracking) => tracking.feeds[LYRICS]!.health;
const running = () => play(T0, T0 + 5_000, (now) => now);

describe("noticing a stopped feed", () => {
  it("doesn't warn about a feed that hasn't started yet", () => {
    expect(health(play(T0, T0 + 120_000, () => undefined, false))).toBe("waiting");
  });

  it("never warns about a still picture while frames keep arriving", () => {
    let tracking = running();
    for (let now = T0 + 6_000; now < T0 + 600_000; now += 1000) tracking = track(tracking, report(now, { unchangedSince: T0 }), [LYRICS], now);
    expect(health(tracking)).toBe("good");
  });

  it("warns after 3 seconds when the sender has gone, 10 when it is only quiet", () => {
    const last = T0 + 5_000;
    expect(health(play(T0 + 6_000, last + 2_000, () => last, false, running()))).toBe("good");
    expect(health(play(T0 + 6_000, last + 3_000, () => last, false, running()))).toBe("stopped");
    expect(health(play(T0 + 6_000, last + 9_000, () => last, true, running()))).toBe("good");
    expect(health(play(T0 + 6_000, last + 10_000, () => last, true, running()))).toBe("stopped");
  });

  it("clears by itself when the feed comes back, and remembers the stop", () => {
    const last = T0 + 5_000;
    const stopped = play(T0 + 6_000, last + 12_000, () => last, false, running());
    const back = track(stopped, report(last + 13_000), [LYRICS], last + 13_000);
    expect(back.feeds[LYRICS]).toMatchObject({ health: "good", stops: [{ at: last, ms: 13_000 }], since: T0 });
  });

  it("doesn't warn just because the computer slept or the receiver restarted", () => {
    const woke = T0 + 3_600_000;
    const awake = track(running(), report(T0 + 5_000), [LYRICS], woke);
    expect(health(awake)).toBe("good");
    expect(health(play(woke + 1_000, woke + 5_000, (now) => now, true, awake))).toBe("good");
    expect(health(play(woke + 1_000, woke + 11_000, () => T0 + 5_000, false, awake))).toBe("stopped");
    const restarted = { ...running(), graceUntil: T0 + 16_000 };
    expect(health(play(T0 + 6_000, T0 + 15_000, () => undefined, false, restarted))).toBe("good");
  });

  it("stays quiet once dismissed, then warns again next time", () => {
    const last = T0 + 5_000;
    const status = (tracking: Tracking): MonitorStatus => ({ found: [], feeds: [{ source: LYRICS, name: "Lyrics", watch: true, found: true, ...tracking.feeds[LYRICS]! }] });
    const stopped = play(T0 + 6_000, last + 5_000, () => last, false, running());
    expect(stoppedFeeds(status(stopped))).toHaveLength(1);
    const dismissed = track(dismissStopped(stopped), report(last, { connected: false }), [LYRICS], last + 6_000);
    expect(stoppedFeeds(status(dismissed))).toHaveLength(0);
    const back = play(last + 7_000, last + 9_000, (now) => now, true, dismissed);
    expect(stoppedFeeds(status(play(last + 10_000, last + 13_000, () => last + 9_000, false, back)))).toHaveLength(1);
  });
});

describe("saying which feeds stopped", () => {
  const stopped = (source: string, name: string): FeedStatus => ({ source, name, watch: true, found: false, health: "stopped", stoppedAt: T0, stops: [] });
  it("names one feed and where it comes from", () => {
    expect(warningFor([stopped(LYRICS, "Lyrics")], T0 + 12_000)).toEqual({ title: "Lyrics has stopped.", detail: "Nothing has arrived from EasyWorship for 12 s." });
  });
  it("lists several, and points at the computer they share", () => {
    const all = [stopped(LYRICS, "Lyrics"), stopped("MSI (vMix - Output 1)", "vMix output"), stopped("MSI (vMix - Output 2)", "Camera")];
    expect(warningFor(all, T0)).toEqual({ title: "Lyrics, vMix output and Camera have stopped.", detail: "They all come from MSI, so check that computer first." });
    expect(warningFor([all[0]!, stopped("STAGE (Cam)", "Stage")], T0).detail).toContain("different computers");
  });
  it("writes times in plain words", () => {
    expect([ago(900), ago(59_000), ago(240_000), ago(3_900_000)]).toEqual(["0 s", "59 s", "4 min", "1 h 5 min"]);
  });
});

describe("where a feed goes", () => {
  const input = (patch: Partial<ArrangedInput>) => ({ key: "k", number: 6, type: "NDI", title: "", name: "Lyrics", group: "word", state: "Running", ...patch }) as ArrangedInput;
  it("finds the vMix input by its NDI name, unless one was chosen", () => {
    const inputs = [input({ key: "a", title: `NDI ${LYRICS}` }), input({ key: "b", title: "Something else" })];
    expect(vmixInputFor({ source: LYRICS }, inputs)?.key).toBe("a");
    expect(vmixInputFor({ source: LYRICS, to: "vmix:b" }, inputs)?.key).toBe("b");
    expect(vmixInputFor({ source: LYRICS, to: "easyworship" }, inputs)).toBeUndefined();
    expect(routeOf({ source: LYRICS }, inputs)).toBe("EasyWorship to vMix");
    expect(routeOf({ source: "MSI (vMix - Output 2)", to: "easyworship" }, inputs)).toBe("vMix to EasyWorship");
    expect(routeOf({ source: "MSI (vMix - Output 1)" }, inputs)).toBe("From vMix");
  });
  it("uses three columns once there are more than four feeds", () => {
    expect([1, 2, 4, 5, 9, 12].map(wallColumns)).toEqual([1, 2, 2, 3, 3, 3]);
  });
});

describe("saved settings", () => {
  const feed = { source: LYRICS, name: "Lyrics", watch: true };
  it("accepts good ones and refuses the rest", () => {
    expect(isMonitorSettings({ feeds: [feed], chime: true })).toBe(true);
    expect(isMonitorSettings({ feeds: [{ ...feed, name: "" }] })).toBe(false);
    expect(isMonitorSettings({ feeds: Array.from({ length: 31 }, () => feed) })).toBe(false);
    expect(isMonitorSettings({ feeds: [], warnElsewhere: "yes" })).toBe(false);
    expect(isMonitorSettings(null)).toBe(false);
  });
});
