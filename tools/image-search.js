#!/usr/bin/env node
'use strict';

/**
 * Image search via a real Edge browser (no API key).
 * Usage: node tools/image-search.js "猫咪" [limit]
 * Prints JSON: {ok, query, source, items:[{url,title}]}
 */
const { chromium } = require('playwright-core');

const EDGE = process.env.WHALE_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const query = String(process.argv[2] || '').trim();
const limit = Math.max(1, Math.min(12, Number(process.argv[3]) || 8));

(async () => {
  if (!query) throw new Error('query required');
  const browser = await chromium.launch({ headless: true, executablePath: EDGE, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36' });
    await page.goto('https://image.baidu.com/search/index?tn=baiduimage&word=' + encodeURIComponent(query), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(5000);
    const items = await page.evaluate(() => [...document.querySelectorAll('img')].map((img) => ({
      url: img.getAttribute('data-objurl') || img.getAttribute('data-original') || '',
      title: img.alt || '',
    })).filter((x) => /^https?:\/\//i.test(x.url)).filter((x) => !/gips|logo|favicon/i.test(x.url)));
    const seen = new Set();
    const out = [];
    for (const it of items) {
      if (seen.has(it.url)) continue;
      seen.add(it.url);
      out.push({ url: it.url, title: it.title.slice(0, 80) });
      if (out.length >= limit) break;
    }
    console.log(JSON.stringify({ ok: true, query, source: 'baidu', items: out }));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.log(JSON.stringify({ ok: false, error: String(e && e.message || e).slice(0, 300) }));
  process.exitCode = 1;
});
