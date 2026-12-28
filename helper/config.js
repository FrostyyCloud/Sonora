// Estado de login do helper: credenciais do Google (OAuth) ou cookie, guardados cifrados com o Windows (DPAPI).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const DIR = process.env.SONORA_HELPER_DIR || process.cwd();
fs.mkdirSync(DIR, { recursive: true });
const FILE = path.join(DIR, 'youtube-login.bin');

const SCRIPT = (mode) => mode === 'protect'
  ? '$s = [Console]::In.ReadToEnd(); ConvertTo-SecureString -String $s -AsPlainText -Force | ConvertFrom-SecureString'
  : '$s = [Console]::In.ReadToEnd().Trim(); $ss = ConvertTo-SecureString -String $s; [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($ss))';
const PS = (mode) => ['-NoProfile', '-NonInteractive', '-Command', SCRIPT(mode)];
const dpapi = (mode, input) => execFileSync('powershell.exe', PS(mode), { input, encoding: 'utf8', windowsHide: true }).trim();

export const state = { creds: null, cookie: '' };
try {
  const j = JSON.parse(dpapi('unprotect', fs.readFileSync(FILE, 'utf8')));
  state.creds = j.creds || null;
  state.cookie = j.cookie || '';
} catch {}

export function persist() {
  if (!state.creds && !state.cookie) { try { fs.unlinkSync(FILE); } catch {} return; }
  fs.writeFileSync(FILE, dpapi('protect', JSON.stringify({ creds: state.creds, cookie: state.cookie })));
}
export const loadConfig = () => ({ cookie: state.cookie });