/**
 * A pretend vMix laid out like the church's Sunday session (Nov 2026 photo), for tests and the
 * mock vMix server. Not used by the app itself.
 */
export const CHURCH_INPUTS: { type: string; title: string }[] = [
  { type: "Capture", title: "USB Capture HDMI" },
  { type: "Audio", title: "Offline - Audio Microphone" },
  { type: "PowerPoint", title: "Announcement Church 19072026.pptx" },
  { type: "GT", title: "Offering" },
  { type: "NDI", title: "Bible and Song Overlay" },
  { type: "NDI", title: "Announcement" },
  { type: "Video", title: "MONTAGE COGFAN.mp4" },
  { type: "Image", title: "TITHE AND OFFERING.png" },
  { type: "Video", title: "Welcome to Church" },
  { type: "VideoList", title: "List - 05 Day by Day - Sweet Hour of Prayer" },
  { type: "Zoom", title: "Zoom" },
  { type: "GT", title: "Sermon Title Overlay" },
  { type: "Video", title: "UP NEXT - Up Next Motion - Announcements" },
  { type: "Video", title: "Countdown" },
  { type: "Capture", title: "LOOPBACK" },
  { type: "Image", title: "IG CANVAS" },
  { type: "Image", title: "Corner logo" },
  { type: "PowerPoint", title: "RCCG_Stirling_221126.pptx" },
];

export function inputKey(number: number): string {
  return `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
}

export type FixtureState = { preview: number; active: number; overlays: (number | null)[]; streaming: boolean; recording: boolean; fadeToBlack: boolean; external?: boolean; masterMuted?: boolean; mutedInputs?: number[]; pausedInputs?: number[]; words?: Record<string, string>; loopInputs?: number[]; track?: number; volumes?: Record<number, number> };

/** The tracks in the church's music list (input 10). */
export const TRACKS = ["C:\\Music\\05 Day by Day.mp3", "C:\\Music\\Sweet Hour of Prayer.mp3", "C:\\Music\\07 It Is Well with My Soul.mp3"];

/** Input types that carry sound, and so report volume and meters. */
const WITH_SOUND = new Set(["Capture", "Audio", "NDI", "Video", "VideoList", "Zoom"]);

export function vmixXml(state: FixtureState, inputs = CHURCH_INPUTS): string {
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const flag = (value: boolean) => (value ? "True" : "False");
  const items = inputs.map((input, index) => {
    const number = index + 1;
    const sound = WITH_SOUND.has(input.type) ? ` muted="${flag(state.mutedInputs?.includes(number) ?? false)}" volume="${((state.volumes?.[number] ?? 100) / 100) ** 4 * 100}" balance="0" solo="False" audiobusses="M" meterF1="0.12" meterF2="0.1"` : "";
    const length = /^Video/.test(input.type) ? 90_000 : 0;
    const words = input.type === "GT" ? Object.entries(state.words ?? { "Headline.Text": "Walking in Faith", "Speaker.Text": "Pastor Ade" }).map(([name, value], at) => `<text index="${at}" name="${name}">${escape(value)}</text>`).join("") : "";
    const list = input.type === "VideoList" ? `<list>${TRACKS.map((track, at) => `<item enabled="true"${at === (state.track ?? 1) - 1 ? ' selected="true"' : ""}>${escape(track)}</item>`).join("")}</list>` : "";
    return `<input key="${inputKey(number)}" number="${number}" type="${input.type}" title="${escape(input.title)}" shortTitle="${escape(input.title)}" state="${state.pausedInputs?.includes(number) ? "Paused" : "Running"}" position="${length ? 15_000 : 0}" duration="${length}" loop="${flag(state.loopInputs?.includes(number) ?? false)}"${sound}>${escape(input.title)}${words}${list}</input>`;
  }).join("");
  const overlays = [1, 2, 3, 4, 5, 6, 7, 8].map((channel) => {
    const value = state.overlays[channel - 1];
    return value ? `<overlay number="${channel}">${value}</overlay>` : `<overlay number="${channel}"/>`;
  }).join("");
  // Like vMix 24 and later, streaming and recording carry attributes.
  return `<vmix><version>29.0.0.50</version><edition>HD</edition><inputs>${items}</inputs><overlays>${overlays}</overlays><preview>${state.preview}</preview><active>${state.active}</active><fadeToBlack>${flag(state.fadeToBlack)}</fadeToBlack><transitions><transition number="1" effect="Fade" duration="500"/></transitions><recording${state.recording ? ' duration="8" filename1="C:\\Videos\\Service.mp4"' : ""}>${flag(state.recording)}</recording><external>${flag(state.external ?? false)}</external><streaming${state.streaming ? ' channel1="True" channel2="False" channel3="False"' : ""}>${flag(state.streaming)}</streaming><playList>False</playList><multiCorder>False</multiCorder><mix number="2"><preview>9</preview><active>9</active></mix><audio><master volume="100" muted="${flag(state.masterMuted ?? false)}" meterF1="0.2" meterF2="0.18" headphonesVolume="100"/></audio></vmix>`;
}
