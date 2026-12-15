import fs from 'node:fs';

export function readWhaleConfig(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

export function readMode(file) {
  try {
    const m = String(JSON.parse(fs.readFileSync(file, 'utf8')).mode || 'off');
    return ['off', 'shadow', 'active'].includes(m) ? m : 'off';
  } catch { return 'off'; }
}
