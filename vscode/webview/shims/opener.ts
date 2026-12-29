import { request } from '../host';
import { unsupported } from './unsupported';

export async function openUrl(url: string): Promise<void> {
  await request({ method: 'openExternal', url });
}
export const revealItemInDir = unsupported('revealItemInDir');
