import { Data3DTexture, RGBAFormat, UnsignedByteType, LinearFilter, RepeatWrapping } from "three";
const EMPTY = new Uint8Array(4);
export function fieldTexture(): Data3DTexture {
  const texture = new Data3DTexture(EMPTY.slice(), 1, 1, 1);
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.format = RGBAFormat;
  texture.type = UnsignedByteType;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

