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

export type FixtureState = { preview: number; active: number; overlays: (number | null)[]; streaming: boolean; recording: boolean; fadeToBlack: boolean; external?: boolean };

export function vmixXml(state: FixtureState, inputs = CHURCH_INPUTS): string {
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const items = inputs.map((input, index) => {
    const number = index + 1;
    return `<input key="${inputKey(number)}" number="${number}" type="${input.type}" title="${escape(input.title)}" shortTitle="${escape(input.title)}" state="Running" position="0" duration="0" loop="False">${escape(input.title)}</input>`;
  }).join("");
  const overlays = [1, 2, 3, 4, 5, 6, 7, 8].map((channel) => {
    const value = state.overlays[channel - 1];
    return value ? `<overlay number="${channel}">${value}</overlay>` : `<overlay number="${channel}"/>`;
  }).join("");
  const flag = (value: boolean) => (value ? "True" : "False");
  return `<vmix><version>29.0.0.50</version><edition>HD</edition><inputs>${items}</inputs><overlays>${overlays}</overlays><preview>${state.preview}</preview><active>${state.active}</active><fadeToBlack>${flag(state.fadeToBlack)}</fadeToBlack><transitions><transition number="1" effect="Fade" duration="500"/></transitions><recording>${flag(state.recording)}</recording><external>${flag(state.external ?? false)}</external><streaming>${flag(state.streaming)}</streaming><playList>False</playList><multiCorder>False</multiCorder></vmix>`;
}
