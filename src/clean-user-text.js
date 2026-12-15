/** Remove adapter-injected context so memory only sees the actual user text. */

const INJECTED_BLOCKS = [
  // adapter 注入的 cycle 控制标记（schema 见 platform-adapter/lib/session-watch.js
  // buildCycleControl）。它总在最前面，必须先剥离；必须和 cleanRecallQuery 的规则
  // 保持一致（顺序 + 正则）。
  /^【cycle 控制】[^\n]*(?:\n+|$)/,
  /^【身份绑定】[\s\S]*?(?=\n\n(?:\[|【)|$)/,
  /^【群聊连续性】[\s\S]*?(?=\n\n(?:\[|【)|$)/,
  /^【图片对应[^\n]*】[\s\S]*?(?=\n\n(?:\[|【)|$)/,
  /^【上轮之后新增的群记录[^\n]*】[\s\S]*?(?=\n\n(?:\[|【)|$)/,
  /^【最近群聊记录[^\n]*】[\s\S]*?(?=\n\n(?:\[|【)|$)/,
];

function cleanUserText(text) {
  let s = String(text || '').trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const re of INJECTED_BLOCKS) {
      const next = s.replace(re, '').trim();
      if (next !== s) { s = next; changed = true; }
    }
  }
  s = s.replace(/（系统提示，不是主人发的消息）[\s\S]*$/, '').trim();
  s = s.replace(/^现在没人说话。[\s\S]*$/, '').trim();
  s = s.replace(/^你自己想主动给主人发一条微信[\s\S]*$/, '').trim();
  s = s.replace(/^\[[^\]]{1,100}\]\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\s+[^：:\n]{1,100}[：:]\s*/, '').trim();
  s = s.replace(/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\s+[^：:\n]{1,100}[：:]\s*/, '').trim();
  s = s.replace(/^\[[^\]]{1,100}\]\s*/, '').trim();
  return s;
}

module.exports = { cleanUserText };
