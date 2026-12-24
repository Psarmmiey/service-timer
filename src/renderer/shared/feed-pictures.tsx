import { useEffect, useRef, useState } from "react";
import { pictureKey, type PictureKey, type PictureMessage, type PictureRequest, type PictureSize } from "../../shared/monitor";

/** How far ahead sound is lined up, so small delays on the network don't make gaps. */
const SOUND_LEAD_S = 0.12;

type Draw = (width: number, height: number, data: Uint8Array) => void;
type Sound = { source: string; listen: boolean; onLevel: (levels: number[]) => void };

let port: MessagePort | null = null;
let asked = false;
/** The last picture of each feed, so one that has stopped still shows it after changing screens. */
const last = new Map<string, Parameters<Draw>>();
const drawers = new Map<PictureKey, Set<Draw>>();
let sound: Sound | null = null;
let audio: AudioContext | null = null;
let playAt = 0;

const tell = (request: PictureRequest) => port?.postMessage(request);

function tellWants(): void {
  // Nobody is looking at a hidden window, so save the network unless someone is listening.
  const pictures = document.hidden && !sound?.listen ? [] : [...drawers.keys()];
  tell({ type: "want", pictures, sound: sound ? { source: sound.source, listen: sound.listen } : undefined });
}

function onMessage(message: PictureMessage): void {
  if (message.type === "picture") {
    const { picture, width, height, data } = message;
    drawers.get(picture)?.forEach((draw) => draw(width, height, data));
    if (picture.startsWith("small|")) last.set(picture.slice("small|".length), [width, height, data]);
    tell({ type: "drawn", picture: message.picture });
  } else if (sound?.source !== message.source) {
    return;
  } else if (message.type === "level") {
    sound.onLevel(message.levels);
  } else if (sound.listen) {
    play(message.rate, message.channels);
  }
}

function play(rate: number, channels: Float32Array[]): void {
  const samples = channels[0]?.length ?? 0;
  if (!samples) return;
  audio ??= new AudioContext();
  const buffer = audio.createBuffer(channels.length, samples, rate);
  channels.forEach((data, index) => buffer.copyToChannel(new Float32Array(data), index));
  const node = audio.createBufferSource();
  node.buffer = buffer;
  node.connect(audio.destination);
  // Start again after a gap, or if this laptop's clock has let the sound fall far behind.
  if (playAt < audio.currentTime || playAt > audio.currentTime + SOUND_LEAD_S * 4) playAt = audio.currentTime + SOUND_LEAD_S;
  node.start(playAt);
  playAt += buffer.duration;
}

function stopSound(): void {
  void audio?.close();
  audio = null;
  playAt = 0;
}

function open(): void {
  if (asked) return;
  asked = true;
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.data !== "monitor:pictures" || !event.ports[0]) return;
    // A fresh port arrives whenever the receiver starts again.
    port?.close();
    port = event.ports[0];
    port.onmessage = ({ data }) => onMessage(data as PictureMessage);
    tellWants();
  });
  document.addEventListener("visibilitychange", tellWants);
  window.api.openPictures();
}

export function FeedPicture({ source, size, className = "" }: { source: string; size: PictureSize; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    setDrawn(false);
    const context = canvas.current?.getContext("2d", { alpha: false });
    if (!context) return;
    const draw: Draw = (width, height, data) => {
      const target = context.canvas;
      if (target.width !== width || target.height !== height) {
        target.width = width;
        target.height = height;
      }
      context.putImageData(new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), width, height), 0, 0);
      setDrawn(true);
    };
    const before = last.get(source);
    if (before) draw(...before);
    const key = pictureKey(source, size);
    const others = drawers.get(key) ?? new Set();
    drawers.set(key, others.add(draw));
    open();
    tellWants();
    return () => {
      others.delete(draw);
      if (!others.size) drawers.delete(key);
      tellWants();
    };
  }, [source, size]);
  return <canvas ref={canvas} data-drawn={drawn} className={`absolute inset-0 size-full object-contain ${drawn ? "" : "invisible"} ${className}`} />;
}

/** Sound level of a feed shown large (left and right, 0 to 1), and whether to play it here. */
export function useFeedSound(source: string, listen: boolean): number[] {
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(() => {
    sound = { source, listen, onLevel: setLevels };
    tellWants();
    return () => {
      sound = null;
      stopSound();
      tellWants();
    };
  }, [source, listen]);
  useEffect(() => {
    if (!levels.length) return;
    const timer = setTimeout(() => setLevels([]), 1_000);
    return () => clearTimeout(timer);
  }, [levels]);
  return levels;
}

/** Every feed as large as fits. More than nine scroll. */
export function wallStyle(count: number, columns: number, rowPx = 220): React.CSSProperties {
  return { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: count > 9 ? `${rowPx}px` : "minmax(0, 1fr)" };
}
