import { expect, it } from "vitest";
import { int32s } from "../src/state/stream-fetch";
import { decode } from "../src/state/playback-data";

it("keeps signed layout indices and an empty layout aligned", () => {
  const source = Int32Array.of(0, 1, -1, 0x7fffffff, -0x80000000);
  const decoded = int32s(Buffer.from(source.buffer).toString("base64"));
  expect([...decoded]).toEqual([...source]);
  expect(decoded.byteOffset).toBe(0);
  expect(int32s("").length).toBe(0);
});

it("keeps every reference-frame float bit, including signed zero", () => {
  const bits = Uint32Array.of(0, 0x80000000, 0x3f800000, 0xc0500000, 0x00000001);
  const bytes = decode(Buffer.from(bits.buffer).toString("base64"));
  expect([...new Uint32Array(bytes.buffer, bytes.byteOffset, bits.length)]).toEqual([...bits]);
});
