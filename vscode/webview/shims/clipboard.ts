import { request } from '../host';
import { unsupported } from './unsupported';

export async function writeText(text: string): Promise<void> {
  await request({ method: 'writeClipboard', text });
}
export const readText = unsupported('clipboard.readText');
