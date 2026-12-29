import { request } from '../host';
import { parseImagePath } from '../imageSrc';
import { unsupported } from './unsupported';

/** Reads an image. The extension host validates the path. */
export async function readFile(path: string): Promise<Uint8Array> {
  return (await request({ method: 'readImage', ...parseImagePath(path) })) as Uint8Array;
}
export const readTextFile = unsupported('readTextFile');
export const writeTextFile = unsupported('writeTextFile');
