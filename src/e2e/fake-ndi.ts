import grandi, { type Sender } from "grandi";

/** Real NDI senders for tests, standing in for EasyWorship and vMix. */
export type FakeFeed = { source: string; stop: () => Promise<void> };

export async function startFakeFeed(name: string, options: { colour: [number, number, number]; still?: boolean; width?: number; height?: number; tone?: boolean }): Promise<FakeFeed> {
  const { width = 1280, height = 720, colour } = options;
  const sender: Sender = await grandi.send({ name, clockVideo: false, clockAudio: false });
  const data = Buffer.alloc(width * height * 4);
  for (let at = 0; at < data.length; at += 4) {
    const shade = 0.4 + 0.6 * (Math.floor(at / 4 / width) / height);
    data.set([colour[2] * shade, colour[1] * shade, colour[0] * shade, 0], at);
  }
  const bar = Buffer.alloc(width * 4 * 40, 255);
  let frame = 0;
  let sending: Promise<void> = Promise.resolve();
  const timer = setInterval(() => {
    sending = sending.then(async () => {
      const picture = options.still ? data : Buffer.from(data);
      if (!options.still) bar.copy(picture, ((frame * 8) % (height - 40)) * width * 4);
      frame += 1;
      await sender.video({ xres: width, yres: height, frameRateN: 20_000, frameRateD: 1000, pictureAspectRatio: width / height, fourCC: grandi.FourCC.BGRX, frameFormatType: grandi.FrameType.Progressive, lineStrideBytes: width * 4, data: picture });
      if (options.tone) {
        const samples = 2400;
        const wave = Float32Array.from({ length: samples * 2 }, (_, index) => 0.5 * Math.sin((2 * Math.PI * 440 * (index % samples)) / 48_000));
        await sender.audio({ sampleRate: 48_000, channels: 2, samples, channelStrideBytes: samples * 4, fourCC: grandi.FourCC.FLTp, data: Buffer.from(wave.buffer) });
      }
    });
  }, 50);
  return {
    source: sender.sourceName(),
    async stop() {
      clearInterval(timer);
      await sending;
      sender.destroy();
    },
  };
}
