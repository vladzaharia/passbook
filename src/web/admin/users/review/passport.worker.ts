import { type PassportDetector, type PassportFrames, readPassportFrames } from './passport.ts';

const capture = globalThis as unknown as {
  TextDetector?: new () => PassportDetector;
  onmessage: (event: MessageEvent<PassportFrames>) => void;
  postMessage: (date: string | null) => void;
};

capture.onmessage = async ({ data }) => {
  capture.postMessage(await readPassportFrames(data, capture.TextDetector));
};
