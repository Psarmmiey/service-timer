import { useEffect, useRef, useState } from "react";
import type { AppState } from "../../shared/ipc";
import { pickVideoDevice, type VideoChoice, type VideoDevice } from "../../shared/vmix";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../shared/ui";
import { send } from "./common";

/**
 * Moving pictures for the Stream console. vMix shares its output as a webcam ("vMix Video") when
 * its External output is on; the console plays that like any webcam. Anything missing, and the
 * panes fall back to vMix's still snapshots.
 */

/** The webcams on this computer, kept up to date as they come and go. */
export function useVideoDevices(): VideoDevice[] {
  const [devices, setDevices] = useState<VideoDevice[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let cancelled = false;
    const read = () => void media.enumerateDevices()
      .then((all) => {
        if (cancelled) return;
        setDevices(all.filter((device) => device.kind === "videoinput" && device.label).map(({ deviceId, label }) => ({ deviceId, label })));
      })
      .catch(() => undefined);
    read();
    media.addEventListener("devicechange", read);
    return () => {
      cancelled = true;
      media.removeEventListener("devicechange", read);
    };
  }, []);
  return devices;
}

export type VideoFeed = { stream: MediaStream | null; problem: string | null };

/** Opens a webcam while a device is given; closes it when not. Tries again every few seconds after a failure. */
export function useVideoStream(device: VideoDevice | null): VideoFeed {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setStream(null);
    setProblem(null);
    if (!device || !navigator.mediaDevices?.getUserMedia) return;
    let cancelled = false;
    let opened: MediaStream | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const fail = (message: string) => {
      if (cancelled) return;
      setStream(null);
      setProblem(message);
      retry = setTimeout(() => setAttempt((value) => value + 1), 5000);
    };
    // No size or frame rate asked for: vMix's webcam only offers its own, and asking can make it refuse.
    navigator.mediaDevices.getUserMedia({ audio: false, video: { deviceId: { exact: device.deviceId } } })
      .then((media) => {
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        opened = media;
        media.getVideoTracks()[0]?.addEventListener("ended", () => fail(`${device.label} stopped.`));
        setStream(media);
      })
      .catch((error: unknown) => fail(`Couldn't open ${device.label}${error instanceof Error && error.message ? ` (${error.message})` : ""}.`));
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
      opened?.getTracks().forEach((track) => track.stop());
    };
  }, [device?.deviceId, attempt]);
  return { stream, problem };
}

/** A playing webcam, filling its pane. */
export function VideoSurface({ stream, label }: { stream: MediaStream; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} aria-label={label} autoPlay muted playsInline disablePictureInPicture className="absolute inset-0 size-full bg-black object-contain" />;
}

const OFF = "off";
const AUTO = "auto";

/** Choose where Preview and Live get their moving pictures. */
export function VideoSettingsDialog({ state, devices, open, onOpenChange }: { state: AppState; devices: VideoDevice[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const saved = state.settings.vmix?.video ?? {};
  const live = saved.live ?? AUTO;
  const preview = saved.preview ?? OFF;
  const external = state.vmix.state?.external ?? false;
  const autoFound = pickVideoDevice(devices, "live", AUTO);
  const save = (patch: { live?: VideoChoice; preview?: VideoChoice }) => {
    const vmix = state.settings.vmix;
    if (!vmix) return;
    send({ type: "saveSettings", settings: { ...state.settings, vmix: { ...vmix, video: { ...saved, ...patch } } } });
  };
  // A chosen webcam that isn't plugged in still shows, so the choice isn't silently lost.
  const options = (choice: VideoChoice) => {
    const labels = devices.map((device) => device.label);
    if (choice !== OFF && choice !== AUTO && !labels.includes(choice)) labels.push(choice);
    return labels.map((label) => <SelectItem key={label} value={label}>{devices.some((device) => device.label === label) ? label : `${label} (not found)`}</SelectItem>);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[560px]">
        <DialogTitle>Video in Preview and Live</DialogTitle>
        <DialogDescription>vMix shares its pictures as webcams called vMix Video. Without them, the console shows still pictures that refresh about once a second.</DialogDescription>
        <div className="mt-4 grid gap-4 text-sm">
          <label className="grid gap-1">
            <span className="font-medium">Live</span>
            <Select value={live} onValueChange={(value) => save({ live: value })}>
              <SelectTrigger aria-label="Live video"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>Automatic: vMix Video{autoFound ? "" : " (not found)"}</SelectItem>
                {options(live)}
                <SelectItem value={OFF}>Still pictures</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs text-zinc-500">Shows exactly what's going out, graphics on top included. Works on every vMix edition, HD too.</span>
          </label>
          <label className="grid gap-1">
            <span className="font-medium">Preview</span>
            <Select value={preview} onValueChange={(value) => save({ preview: value })}>
              <SelectTrigger aria-label="Preview video"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={OFF}>Still pictures</SelectItem>
                {options(preview)}
              </SelectContent>
            </Select>
            <span className="text-xs text-zinc-500">Needs vMix 4K, Pro or MAX. In vMix, click the cog beside External, set Output 2 to Preview, then choose vMix Video External 2 here.</span>
          </label>
          <div className="flex items-center gap-3 rounded-md border border-zinc-200 p-3">
            <div className="flex-1">
              <div className="font-medium">vMix External output: {external ? "on" : "off"}</div>
              <div className="text-xs text-zinc-500">The vMix Video webcams only show pictures while External is on. The console switches it on when it needs it. If Live stays black, click the cog beside External in vMix, then Settings, and choose vMix Video / Streaming.</div>
            </div>
            {external ? null : <Button size="sm" onClick={() => send({ type: "vmixExternal", on: true })}>Turn on</Button>}
          </div>
        </div>
        <div className="mt-6 flex justify-end"><Button onClick={() => onOpenChange(false)}>Done</Button></div>
      </DialogContent>
    </Dialog>
  );
}
