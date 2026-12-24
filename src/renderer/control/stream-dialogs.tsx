import { ChevronLeft, ChevronRight, Pause, Play, Repeat, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AppState } from "../../shared/ipc";
import type { ArrangedInput } from "../../shared/vmix";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from "../shared/ui";
import { send } from "./common";

/** A sound meter. vMix gives amplitude; ears (and mixers) work in decibels, so show -60 to 0 dB. */
export function Meter({ level, muted }: { level: number; muted: boolean }) {
  const db = level > 0 ? 20 * Math.log10(level) : -60;
  const width = muted ? 0 : Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200" aria-hidden="true">
      <div className={`h-full rounded-full transition-[width] duration-300 ${db > -3 ? "bg-red-600" : "bg-green-600"}`} style={{ width: `${width}%` }} />
    </div>
  );
}

/** One input's volume. Follows vMix, except while it is being dragged. */
function VolumeSlider({ input }: { input: ArrangedInput }) {
  const actual = input.sound?.volume ?? 0;
  const [dragged, setDragged] = useState<number | null>(null);
  const release = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const change = (volume: number) => {
    setDragged(volume);
    if (release.current) clearTimeout(release.current);
    // Send the latest position a few times a second, not every pixel, so presses don't queue up.
    if (sending.current) clearTimeout(sending.current);
    sending.current = setTimeout(() => {
      send({ type: "vmixVolume", key: input.key, volume });
      release.current = setTimeout(() => setDragged(null), 1500);
    }, 120);
  };
  const value = dragged ?? actual;
  return (
    <div className="flex items-center gap-2">
      <input type="range" min={0} max={100} value={value} aria-label={`Volume of ${input.name}`} className="h-5 min-w-0 flex-1 accent-zinc-950" onChange={(event) => change(Number(event.target.value))} />
      <span className="w-9 text-right text-xs tabular-nums text-zinc-500">{value}%</span>
    </div>
  );
}

function SoundButton({ input }: { input: ArrangedInput }) {
  const muted = input.sound?.muted ?? false;
  return (
    <Button size="sm" className="w-24" variant={muted ? "outline" : "default"} aria-pressed={!muted} aria-label={`Sound from ${input.name}`} onClick={() => send({ type: "vmixSound", key: input.key, on: muted })}>
      {muted ? <><VolumeX className="size-4" /> Off</> : <><Volume2 className="size-4" /> On</>}
    </Button>
  );
}

/** A video or music list: its tracks, play, repeat and volume, whether or not it is on screen. */
export function PlayerDialog({ input, live, onClose }: { input?: ArrangedInput; live: boolean; onClose: () => void }) {
  const running = input?.state.toLowerCase() === "running";
  return (
    <Dialog open={Boolean(input)} onOpenChange={(open) => { if (!open) onClose(); }}>
      {input ? (
        <DialogContent className="flex max-h-[calc(100vh-48px)] max-w-[560px] flex-col">
          <DialogTitle>{input.name}</DialogTitle>
          <DialogDescription>{live ? "This is live now, so people online see what you change." : "Plays in the background. The live picture doesn't change."}</DialogDescription>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {input.tracks ? <Button size="icon" aria-label="Previous track" onClick={() => send({ type: "vmixStep", key: input.key, forward: false })}><ChevronLeft className="size-4" /></Button> : null}
            <Button variant="default" className="w-28" onClick={() => send({ type: "vmixPlay", key: input.key, on: !running })}>{running ? <><Pause className="size-4" /> Pause</> : <><Play className="size-4" /> Play</>}</Button>
            {input.tracks ? <Button size="icon" aria-label="Next track" onClick={() => send({ type: "vmixStep", key: input.key, forward: true })}><ChevronRight className="size-4" /></Button> : null}
            <Button onClick={() => send({ type: "vmixRestart", key: input.key })}><RotateCcw className="size-4" /> From the start</Button>
            <Button variant={input.loop ? "default" : "outline"} aria-pressed={input.loop === true} onClick={() => send({ type: "vmixLoop", key: input.key, on: !input.loop })}><Repeat className="size-4" /> Repeat</Button>
          </div>
          {input.sound ? (
            <div className="mt-4 grid grid-cols-[1fr_auto] items-center gap-3">
              <VolumeSlider input={input} />
              <SoundButton input={input} />
              {running && input.sound.muted ? <p className="col-span-2 text-xs text-amber-700 dark:text-amber-400" role="status">It's playing, but its sound is off, so nobody can hear it.</p> : null}
            </div>
          ) : null}
          {input.tracks ? (
            <ol className="mt-4 min-h-0 overflow-y-auto rounded-md border border-zinc-200" aria-label="Tracks">
              {input.tracks.map((track, index) => (
                <li key={`${index}-${track.name}`} className="border-b border-zinc-100 last:border-0">
                  <button type="button" aria-current={track.selected ? "true" : undefined} className={`flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-zinc-50 ${track.selected ? "bg-zinc-100 font-semibold" : ""}`} onClick={() => send({ type: "vmixTrack", key: input.key, index })}>
                    <span className="w-5 text-right text-xs tabular-nums text-zinc-500">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{track.name}</span>
                    {track.selected ? <span className="text-xs text-zinc-500">{running ? "Playing" : "Selected"}</span> : null}
                  </button>
                </li>
              ))}
            </ol>
          ) : null}
          <div className="mt-4 flex justify-end"><Button onClick={onClose}>Done</Button></div>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

/** Every input that carries sound, hidden ones too: the microphone usually is. */
export function SoundDialog({ state, open, onOpenChange }: { state: AppState; open: boolean; onOpenChange: (open: boolean) => void }) {
  const inputs = state.vmix.inputs.filter((input) => input.sound);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100vh-48px)] max-w-[520px] flex-col">
        <DialogTitle>Sound</DialogTitle>
        <DialogDescription>What people online hear from each input.</DialogDescription>
        <ul className="mt-4 min-h-0 overflow-y-auto" aria-label="Input sound">
          {inputs.length ? inputs.map((input) => (
              <li key={input.key} className="flex items-center gap-3 border-b border-zinc-100 py-2 last:border-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{input.name}</div>
                  <VolumeSlider input={input} />
                  <div className="mt-1"><Meter level={input.sound!.level} muted={input.sound!.muted} /></div>
                </div>
                <SoundButton input={input} />
              </li>
          )) : <li className="text-sm text-zinc-500">vMix isn't reporting any inputs with sound.</li>}
        </ul>
        <div className="mt-4 flex justify-end"><Button onClick={() => onOpenChange(false)}>Done</Button></div>
      </DialogContent>
    </Dialog>
  );
}

/** Change the words in a title, such as this week's sermon and speaker. */
export function WordsDialog({ input, showing, onClose }: { input?: ArrangedInput; showing: boolean; onClose: () => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    setDraft(Object.fromEntries((input?.texts ?? []).map((text) => [text.name, text.value])));
  }, [input?.key]);
  const save = () => {
    if (input) send({ type: "vmixWords", key: input.key, texts: Object.entries(draft).map(([name, value]) => ({ name, value })) });
    onClose();
  };
  return (
    <Dialog open={Boolean(input)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[calc(100vh-48px)] max-w-[520px] flex-col">
        <DialogTitle>Words on {input?.name}</DialogTitle>
        <DialogDescription>{showing ? "This is on the picture now, so changes show to everyone as soon as you save." : "Nobody sees this until you show it."}</DialogDescription>
        <form className="mt-4 grid min-h-0 gap-3 overflow-y-auto p-0.5" id="title-words" onSubmit={(event) => { event.preventDefault(); save(); }}>
          {(input?.texts ?? []).map(({ name }) => (
            <label key={name} className="grid gap-1 text-xs font-medium">{name.replace(/\.Text$/i, "")}
              <Input value={draft[name] ?? ""} maxLength={500} onChange={(event) => setDraft((current) => ({ ...current, [name]: event.target.value }))} />
            </label>
          ))}
        </form>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="default" type="submit" form="title-words">Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
