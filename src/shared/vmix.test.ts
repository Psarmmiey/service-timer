import { describe, expect, it } from "vitest";
import { arrange, callsFor, callUrl, cleanName, parseVmixXml, pickVideoDevice, strayOverlays, tidyVmixUrl, type VmixState } from "./vmix";
import { inputKey, vmixXml } from "./vmix-fixture";

const base = { preview: 6, active: 1, overlays: [17, null, null, null], streaming: true, recording: false, fadeToBlack: false };
const parse = (overrides: Partial<typeof base> = {}) => parseVmixXml(vmixXml({ ...base, ...overrides }));

describe("reading vMix", () => {
  it("reads inputs, preview, live, overlays and stream state", () => {
    const state = parse();
    expect(state.inputs).toHaveLength(18);
    expect(state.inputs[0]).toMatchObject({ key: inputKey(1), number: 1, type: "Capture", title: "USB Capture HDMI", state: "Running" });
    expect(state.preview).toBe(6);
    expect(state.active).toBe(1);
    expect(state.overlays).toEqual([17, null, null, null, null, null, null, null]);
    expect(state.streaming).toBe(true);
    expect(state.recording).toBe(false);
    expect(state.version).toBe("29.0.0.50");
  });

  it("reads vMix's own documented example", () => {
    const state = parseVmixXml(`<vmix><version>11.0.0.16</version><inputs><input key="26cae087-b7b6-4d45-98e4-de03ab4feb6b" number="1" type="Xaml" title="NewsHD.xaml" state="Paused" position="0" duration="0" muted="True" loop="False" selectedIndex="0">NewsHD.xaml<text index="0" name="Headline">Hello</text></input><input key="55cbe357-a801-4d54-8ff2-08ee68766fae" number="2" type="VirtualSet" title="LateNightNews" state="Paused">LateNightNews<overlay index="0" key="2fe8ff9d"/></input></inputs><overlays><overlay number="1"/><overlay number="2">1</overlay><overlay number="3"/><overlay number="4"/></overlays><preview>1</preview><active>2</active><fadeToBlack>False</fadeToBlack><recording>False</recording><streaming>False</streaming></vmix>`);
    expect(state.inputs.map((input) => input.title)).toEqual(["NewsHD.xaml", "LateNightNews"]);
    expect(state.overlays).toEqual([null, 1, null, null]);
    expect(state.active).toBe(2);
  });
});

describe("reading vMix 24 and later", () => {
  it("sees streaming and recording even though vMix puts attributes on them", () => {
    const xml = (value: string) => `<vmix><version>29.0.0.50</version><inputs></inputs><recording duration="8" filename1="C:\\a.mp4">${value}</recording><streaming channel1="${value}" channel2="False">${value}</streaming></vmix>`;
    expect(parseVmixXml(xml("True"))).toMatchObject({ streaming: true, recording: true });
    expect(parseVmixXml(xml("False"))).toMatchObject({ streaming: false, recording: false });
  });

  it("follows the main mix, not the extra ones", () => {
    const state = parseVmixXml('<vmix><inputs/><mix number="2"><preview>9</preview><active>8</active></mix><preview>1</preview><active>2</active></vmix>');
    expect([state.preview, state.active]).toEqual([1, 2]);
  });

  it("reads sound, with volume as vMix's own slider shows it", () => {
    const state = parseVmixXml(vmixXml({ ...base, masterMuted: true, mutedInputs: [10], volumes: { 10: 50 } }));
    expect(state.master).toMatchObject({ muted: true, volume: 100, level: 0.2 });
    expect(state.inputs[9]!.sound).toMatchObject({ muted: true, volume: 50 });
    expect(state.inputs[16]!.sound).toBeUndefined();
  });

  it("reads tracks and title words", () => {
    const state = parse();
    expect(state.inputs[9]!.tracks).toEqual([
      { name: "05 Day by Day", selected: true },
      { name: "Sweet Hour of Prayer", selected: false },
      { name: "07 It Is Well with My Soul", selected: false },
    ]);
    expect(state.inputs[11]!.texts).toEqual([{ name: "Headline.Text", value: "Walking in Faith" }, { name: "Speaker.Text", value: "Pastor Ade" }]);
  });

  it("reads accents and line breaks written as codes", () => {
    const state = parseVmixXml('<vmix><inputs><input key="a" number="1" type="GT" title="Caf&#233; &amp;#233;"><text index="0" name="T.Text">One&#xA;Two</text></input></inputs></vmix>');
    expect(state.inputs[0]).toMatchObject({ title: "Caf\u00e9 &#233;", texts: [{ name: "T.Text", value: "One\nTwo" }] });
  });
});

describe("the vMix address", () => {
  it("accepts what people type and refuses what can't work", () => {
    expect(tidyVmixUrl("")).toBe("http://127.0.0.1:8088");
    expect(tidyVmixUrl(" 192.168.1.20 ")).toBe("http://192.168.1.20:8088");
    expect(tidyVmixUrl("192.168.1.20:9000/api")).toBe("http://192.168.1.20:9000");
    expect(tidyVmixUrl("http://localhost:80")).toBe("http://localhost:80");
    expect(tidyVmixUrl("ftp://x")).toBeNull();
    expect(tidyVmixUrl("not an address")).toBeNull();
  });
});

describe("arranging the church's inputs", () => {
  it("makes a sensible first guess from the Sunday session", () => {
    const groups = Object.fromEntries(arrange(parse(), {}).map((input) => [input.title, input.group]));
    expect(groups).toMatchObject({
      "USB Capture HDMI": "camera",
      "Offline - Audio Microphone": "hidden",
      "Announcement Church 19072026.pptx": "slides",
      "Offering": "ontop",
      "Bible and Song Overlay": "ontop",
      "Announcement": "word",
      "MONTAGE COGFAN.mp4": "videos",
      "TITHE AND OFFERING.png": "slides",
      "List - 05 Day by Day - Sweet Hour of Prayer": "videos",
      "Zoom": "hidden",
      "Sermon Title Overlay": "ontop",
      "UP NEXT - Up Next Motion - Announcements": "videos",
      "LOOPBACK": "hidden",
      "IG CANVAS": "hidden",
      "Corner logo": "ontop",
      "RCCG_Stirling_221126.pptx": "slides",
    });
  });

  it("gives tidy names and uses the church's own choices first", () => {
    expect(cleanName("Announcement Church 19072026.pptx")).toBe("Announcement Church");
    expect(cleanName("List - 05 Day by Day - Sweet Hour of Prayer")).toBe("05 Day by Day - Sweet Hour of Prayer");
    expect(cleanName("RCCG_Stirling_221126.pptx")).toBe("RCCG Stirling");
    const arranged = arrange(parse(), { [inputKey(6)]: { name: "Lyrics full screen", group: "word" }, [inputKey(17)]: { group: "ontop", channel: 4 } });
    expect(arranged[5]).toMatchObject({ name: "Lyrics full screen", group: "word" });
    expect(arranged[16]!.channel).toBe(4);
  });

  it("spots a camera or slide sent to an overlay by mistake", () => {
    const state = parse({ overlays: [17, 1, null, 6] });
    expect(strayOverlays(state, arrange(state, {})).map((input) => input.title)).toEqual(["USB Capture HDMI", "Announcement"]);
  });

  it("spots one on vMix's newer channels, and fixes it without touching the logo", () => {
    const state = parse({ overlays: [17, null, null, null, null, 1] });
    expect(callsFor({ type: "vmixFixStrays" }, state, arrange(state, {}))).toEqual([{ Function: "OverlayInput6Out" }]);
  });

  it("keeps long titles short enough for the settings file", () => {
    const state = parseVmixXml(vmixXml(base, [{ type: "Video", title: "Very long video title ".repeat(6) }]));
    expect(arrange(state, {})[0]!.name.length).toBeLessThanOrEqual(60);
  });
});

describe("what each button sends", () => {
  const state: VmixState = parse();
  const inputs = arrange(state, {});

  it("previews, then takes with a cut or a fade", () => {
    expect(callsFor({ type: "vmixPreview", key: inputKey(3) }, state, inputs)).toEqual([{ Function: "PreviewInput", Input: inputKey(3) }]);
    expect(callsFor({ type: "vmixPreview", key: inputKey(17) }, state, inputs)).toEqual([]); // on-top graphics never go to preview
    expect(callsFor({ type: "vmixTake", transition: "Cut" }, state, inputs)).toEqual([{ Function: "Cut" }]);
    expect(callsFor({ type: "vmixTake", transition: "Fade" }, state, inputs)).toEqual([{ Function: "Fade", Duration: 600 }]);
  });

  it("puts on-top graphics on their own channel and takes them off wherever they are", () => {
    const giving = inputs.find((input) => input.title === "Offering")!;
    expect(callsFor({ type: "vmixOnTop", key: giving.key, on: true }, state, inputs)).toEqual([{ Function: `OverlayInput${giving.channel}In`, Input: giving.key }]);
    const logo = inputs.find((input) => input.title === "Corner logo")!;
    expect(callsFor({ type: "vmixOnTop", key: logo.key, on: false }, state, inputs)).toEqual([{ Function: "OverlayInput1Out" }]);
    expect(callsFor({ type: "vmixOnTop", key: inputKey(1), on: true }, state, inputs)).toEqual([]); // a camera can't go on top
  });

  it("clears everything on top, or goes all the way back to the camera", () => {
    expect(callsFor({ type: "vmixClearOnTop" }, state, inputs)).toEqual([{ Function: "OverlayInputAllOff" }]);
    const black = parse({ fadeToBlack: true });
    expect(callsFor({ type: "vmixBackToCamera" }, black, arrange(black, {}))).toEqual([
      { Function: "OverlayInputAllOff" },
      { Function: "FadeToBlack" },
      { Function: "CutDirect", Input: inputKey(1) },
    ]);
  });

  it("reconnects an NDI feed by selecting its source again", () => {
    const withSource = arrange(state, { [inputKey(5)]: { ndiSource: "MSI (EasyWorship - Live)" } });
    expect(callsFor({ type: "vmixReconnect", key: inputKey(5) }, state, withSource)).toEqual([{ Function: "NDISelectSourceByName", Input: inputKey(5), Value: "MSI (EasyWorship - Live)" }]);
    expect(callsFor({ type: "vmixReconnect", key: inputKey(9) }, state, withSource)).toEqual([{ Function: "Restart", Input: inputKey(9) }]);
  });

  it("steps slides and tracks, and plays only what can play", () => {
    expect(callsFor({ type: "vmixStep", key: inputKey(3), forward: true }, state, inputs)).toEqual([{ Function: "NextPicture", Input: inputKey(3) }]);
    expect(callsFor({ type: "vmixStep", key: inputKey(10), forward: false }, state, inputs)).toEqual([{ Function: "PreviousItem", Input: inputKey(10) }]);
    expect(callsFor({ type: "vmixStep", key: inputKey(1), forward: true }, state, inputs)).toEqual([]);
    expect(callsFor({ type: "vmixTrack", key: inputKey(10), index: 2 }, state, inputs)).toEqual([{ Function: "SelectIndex", Input: inputKey(10), Value: "3" }]);
    expect(callsFor({ type: "vmixTrack", key: inputKey(10), index: 3 }, state, inputs)).toEqual([]);
    expect(callsFor({ type: "vmixPlay", key: inputKey(7), on: true }, state, inputs)).toEqual([{ Function: "Play", Input: inputKey(7) }]);
    expect(callsFor({ type: "vmixPlay", key: inputKey(1), on: false }, state, inputs)).toEqual([]);
  });

  it("changes sound for one input or everything", () => {
    expect(callsFor({ type: "vmixSound", on: false }, state, inputs)).toEqual([{ Function: "MasterAudioOff" }]);
    expect(callsFor({ type: "vmixSound", key: inputKey(2), on: true }, state, inputs)).toEqual([{ Function: "AudioOn", Input: inputKey(2) }]);
    expect(callsFor({ type: "vmixVolume", key: inputKey(10), volume: 40 }, state, inputs)).toEqual([{ Function: "SetVolume", Input: inputKey(10), Value: "40" }]);
  });

  it("sends only the words that changed", () => {
    const texts = [{ name: "Headline.Text", value: "Grace" }, { name: "Speaker.Text", value: "Pastor Ade" }, { name: "Gone.Text", value: "x" }];
    expect(callsFor({ type: "vmixWords", key: inputKey(12), texts }, state, inputs)).toEqual([{ Function: "SetText", Input: inputKey(12), SelectedName: "Headline.Text", Value: "Grace" }]);
  });

  it("lifts fade to black only when it is on", () => {
    expect(callsFor({ type: "vmixLiftBlack" }, state, inputs)).toEqual([]);
    expect(callsFor({ type: "vmixLiftBlack" }, { ...state, fadeToBlack: true }, inputs)).toEqual([{ Function: "FadeToBlack" }]);
  });

  it("builds vMix API addresses", () => {
    expect(callUrl("http://127.0.0.1:8088", { Function: "OverlayInput2In", Input: "abc def" })).toBe("http://127.0.0.1:8088/api/?Function=OverlayInput2In&Input=abc+def");
  });
});

describe("moving pictures", () => {
  const devices = [
    { deviceId: "a", label: "Integrated Webcam" },
    { deviceId: "b", label: "vMix Video External 2" },
    { deviceId: "c", label: "vMix Video YU12" },
    { deviceId: "d", label: "vMix Video" },
  ];

  it("reads whether vMix's External output is on", () => {
    expect(parse().external).toBe(false);
    expect(parseVmixXml(vmixXml({ ...base, external: true })).external).toBe(true);
  });

  it("plays vMix's program webcam on Live by itself, never the laptop camera", () => {
    expect(pickVideoDevice(devices, "live", undefined)?.deviceId).toBe("d");
    expect(pickVideoDevice(devices, "live", "auto")?.deviceId).toBe("d");
    expect(pickVideoDevice(devices.slice(0, 3), "live", "auto")).toBeNull();
    expect(pickVideoDevice(devices, "live", "off")).toBeNull();
  });

  it("keeps Preview as still pictures unless a webcam is chosen", () => {
    expect(pickVideoDevice(devices, "preview", undefined)).toBeNull();
    expect(pickVideoDevice(devices, "preview", "auto")).toBeNull();
    expect(pickVideoDevice(devices, "preview", "vMix Video External 2")?.deviceId).toBe("b");
    expect(pickVideoDevice(devices, "preview", "Gone camera")).toBeNull();
  });

  it("switches External on only when it is off", () => {
    const state = parse();
    expect(callsFor({ type: "vmixExternal", on: true }, state, [])).toEqual([{ Function: "StartExternal" }]);
    expect(callsFor({ type: "vmixExternal", on: true }, { ...state, external: true }, [])).toEqual([]);
  });
});
