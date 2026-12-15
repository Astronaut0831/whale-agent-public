'use strict';

/** 从用户句子里识别显式纠正；强规则才允许自动 apply。 */

function trim(x) {
  return String(x || '').replace(/^[\s，,。；;：:]+|[\s，,。；;：:]+$/g, '').trim();
}

function detectCorrection(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const cue = /(记错|搞错|说错|弄错|纠正|不对|不是)/.test(raw)
    && /(记错|搞错|说错|弄错|纠正|应该是|其实是|不是)/.test(raw);
  if (!cue) return null;

  // A 不是…，是/应该是…
  let m = raw.match(/不是\s*([^，,。；;！!？?]{2,40})\s*[，,。；;]\s*([^，,。；;！!？?]{0,24}?)(?:应该是|其实是|是)\s*([^，,。；;！!？?]{2,80})/);
  if (m) {
    const before = trim(raw.slice(0, m.index));
    const subject = trim(before.split(/[，,。；;]/).pop());
    const oldHint = trim(m[1]);
    const newPred = trim(m[3]);
    const newFact = subject && !newPred.startsWith(subject) ? subject + '是' + newPred : newPred;
    if (oldHint.length >= 2 && newFact.length >= 4) return { strong: true, cue: true, oldHint, newFact, pattern: 'not-is' };
  }

  // B 是…不是…
  m = raw.match(/([^，,。；;！!？?]{1,24})是\s*([^，,。；;！!？?]{2,60})\s*不是\s*([^，,。；;！!？?]{2,40})/);
  if (m) {
    const subject = trim(m[1]);
    const newPred = trim(m[2]);
    const oldHint = trim(m[3]);
    const newFact = subject && !newPred.startsWith(subject) ? subject + '是' + newPred : newPred;
    if (oldHint.length >= 2 && newFact.length >= 4) return { strong: true, cue: true, oldHint, newFact, pattern: 'is-not' };
  }

  // C 只有新值/只有旧值：只能成为候选
  m = raw.match(/(?:应该是|其实是)\s*([^，,。；;！!？?]{2,80})/);
  if (m) return { strong: false, cue: true, oldHint: '', newFact: trim(m[1]), pattern: 'new-only' };

  m = raw.match(/不是\s*([^，,。；;！!？?]{2,40})/);
  if (m && /(记错|搞错|说错|弄错|纠正)/.test(raw)) {
    return { strong: false, cue: true, oldHint: trim(m[1]), newFact: '', pattern: 'old-only' };
  }
  return null;
}

function isMetaCorrectionText(text) {
  return /(该条记忆|记忆不成立|已作废|本身有效|不是这个意思|否认.{0,20}(过|：|:))/.test(String(text || ''));
}

module.exports = { detectCorrection, isMetaCorrectionText };
