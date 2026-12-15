let until = 0;

export function active(now = Date.now()) {
  return Number(now) < until;
}

export function remaining(now = Date.now()) {
  return Math.max(0, until - Number(now));
}

export function markFailure(ms = 10 * 60 * 1000) {
  until = Date.now() + Math.max(1000, Number(ms) || 0);
  return until;
}

export function clear() {
  until = 0;
}
