// Per-user "offered" claims (ADR 0030, #18): one empty file per agent slug in ~/.whoprompted/offered/, made with exclusive create.
// Whoever creates it may name that agent, across windows and across editors. No vscode import.
import { existsSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { HOOK_HOME } from './setup';

export const OFFERED = join(HOOK_HOME, 'offered');
export const hasOfferedFolder = () => existsSync(OFFERED);

// true: this call made the claim. false: already claimed. undefined: could not claim (permissions, read-only home), so show nothing this start.
export async function claim(slug: string): Promise<boolean | undefined> {
  try {
    await mkdir(OFFERED, { recursive: true });
    await (await open(join(OFFERED, slug), 'wx')).close();
    return true;
  } catch (e: any) {
    return e?.code === 'EEXIST' ? false : undefined;
  }
}
