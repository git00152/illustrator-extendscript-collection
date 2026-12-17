/* Ink Bleed panel: UI, geometry flattening and calls to the host. */
(function () {
  'use strict';

  const ENGINE = window.INKBLEED_ENGINE;
  const MM = ENGINE.MM;
  const STORE_KEY = 'inkbleed.settings.v1';

  const SLIDERS = [
    // group, key, label, min, max, step, unit
    ['g-bleed', 'bleed', '滲み幅', 0, 5, 0.05, 'mm'],
    ['g-bleed', 'uneven', '滲みのムラ', 0, 100, 1, ''],
    ['g-bleed', 'irregular', 'ランダム性', 0, 100, 1, ''],
    ['g-bleed', 'feather', '繊維状の広がり', 0, 100, 1, ''],
    ['g-bleed', 'halo', '外側の淡い滲み', 0, 100, 1, ''],
    ['g-kasure', 'kasure', 'かすれ量', 0, 100, 1, ''],
    ['g-kasure', 'angle', '筆の進む方向', 0, 359, 1, '°'],
    ['g-kasure', 'bristle', '筆跡の細かさ', 0, 100, 1, ''],
    ['g-tex', 'rough', '輪郭のゆらぎ', 0, 100, 1, ''],
    ['g-tex', 'grain', '紙の粒状感', 0, 100, 1, ''],
    ['g-tex', 'scale', 'テクスチャの大きさ', 25, 400, 1, '%'],
    ['g-part', 'falloff', '範囲のぼかし', 0.5, 30, 0.5, 'mm']
  ];
  const KEYS = SLIDERS.map((s) => s[1]);

  const PRESETS = [
    { name: '墨の滲み（和紙）', v: { bleed: 0.8, uneven: 60, irregular: 60, feather: 70, halo: 60, kasure: 0, angle: 0, bristle: 50, rough: 45, grain: 10, scale: 100 } },
    { name: '筆のかすれ', v: { bleed: 0.15, uneven: 30, irregular: 45, feather: 10, halo: 15, kasure: 70, angle: 0, bristle: 55, rough: 50, grain: 20, scale: 100 } },
    { name: '滲み＋かすれ（筆致）', v: { bleed: 0.5, uneven: 50, irregular: 55, feather: 45, halo: 40, kasure: 45, angle: 0, bristle: 50, rough: 45, grain: 15, scale: 100 } },
    { name: '万年筆のフェザリング', v: { bleed: 0.25, uneven: 40, irregular: 45, feather: 90, halo: 25, kasure: 0, angle: 0, bristle: 50, rough: 25, grain: 0, scale: 60 } },
    { name: 'ゴム印・スタンプ', v: { bleed: 0.1, uneven: 25, irregular: 55, feather: 0, halo: 0, kasure: 15, angle: 0, bristle: 80, rough: 35, grain: 55, scale: 100 } },
    { name: 'ほんのり滲み', v: { bleed: 0.3, uneven: 40, irregular: 40, feather: 30, halo: 30, kasure: 0, angle: 0, bristle: 50, rough: 30, grain: 0, scale: 100 } }
  ];
  const CUSTOM = PRESETS.length;
  const RES = [200, 320, 480];

  const $ = (id) => document.getElementById(id);
  const ctrls = {};

  /* ---------- host bridge ---------- */

  function evalJsx(code) {
    return new Promise((resolve) => window.__adobe_cep__.evalScript(code, resolve));
  }

  async function callHost(code) {
    const r = await evalJsx(code);
    if (typeof r !== 'string' || r === 'EvalScript error.' || r.indexOf('ERR:') === 0) {
      throw new HostError(String(r));
    }
    return r.slice(3); // strip "OK:"
  }

  class HostError extends Error {}

  const HOST_MESSAGES = {
    'ERR:nodoc': 'ドキュメントが開かれていません。',
    'ERR:nosel': '効果をかけるオブジェクトを選択してください。（テキスト編集中なら選択ツールに切り替えてください）',
    'ERR:nosession': '対象が見つかりません。選択し直してください。'
  };

  function hostMessage(err) {
    if (err instanceof HostError) {
      return HOST_MESSAGES[err.message] || ('Illustrator 側でエラーが発生しました: ' + err.message.replace(/^ERR:/, ''));
    }
    return 'エラー: ' + (err && err.message ? err.message : err);
  }

  /* ---------- theme ---------- */

  function applyTheme() {
    try {
      const env = JSON.parse(window.__adobe_cep__.getHostEnvironment());
      const c = env.appSkinInfo.panelBackgroundColor.color;
      const r = Math.round(c.red), g = Math.round(c.green), b = Math.round(c.blue);
      const root = document.documentElement.style;
      root.setProperty('--bg', `rgb(${r},${g},${b})`);
      const light = (r + g + b) / 3 > 128;
      root.setProperty('--fg', light ? '#1e1e1e' : '#e6e6e6');
      root.setProperty('--muted', light ? '#555' : '#a0a0a0');
      root.setProperty('--field', light ? '#ffffff' : '#262626');
      root.setProperty('--line', light ? '#b4b4b4' : '#4a4a4a');
    } catch (e) { /* keep defaults */ }
  }

  /* ---------- UI ---------- */

  function decimalsOf(step) {
    const s = String(step);
    return s.indexOf('.') < 0 ? 0 : s.length - s.indexOf('.') - 1;
  }

  function buildSliders() {
    for (const [group, key, label, min, max, step, unit] of SLIDERS) {
      const row = document.createElement('div');
      row.className = 'slider';
      row.innerHTML = `<span class="lbl">${label}</span>` +
        `<input type="range" min="${min}" max="${max}" step="${step}">` +
        `<input type="number" min="${min}" max="${max}" step="${step}">` +
        `<span class="unit">${unit}</span>`;
      $(group).appendChild(row);
      const range = row.children[1], num = row.children[2];
      const dec = decimalsOf(step);
      const c = {
        get: () => Number(Number(range.value).toFixed(dec)),
        set: (v) => {
          v = Math.min(max, Math.max(min, Number(v)));
          if (isNaN(v)) v = min;
          range.value = v;
          num.value = v.toFixed(dec);
        }
      };
      range.addEventListener('input', () => { num.value = Number(range.value).toFixed(dec); onUserChange(); });
      num.addEventListener('change', () => { c.set(num.value); onUserChange(); });
      ctrls[key] = c;
    }
  }

  function applyPreset(i) {
    const p = PRESETS[i];
    if (!p) return;
    for (const k of Object.keys(p.v)) ctrls[k].set(p.v[k]);
  }

  function readUi() {
    const o = {};
    for (const k of KEYS) o[k] = ctrls[k].get();
    o.preset = Number($('preset').value);
    o.quality = Number($('quality').value);
    o.original = Number($('original').value);
    o.combine = $('combine').checked;
    o.seed = Math.max(1, Math.round(Math.abs(Number($('seed').value)) || 1));
    o.auto = $('auto').checked;
    return o;
  }

  function writeUi(o) {
    for (const k of KEYS) ctrls[k].set(o[k]);
    $('preset').value = String(o.preset);
    $('quality').value = String(o.quality);
    $('original').value = String(o.original);
    $('combine').checked = !!o.combine;
    $('seed').value = String(o.seed);
    $('auto').checked = !!o.auto;
  }

  function defaults() {
    const o = Object.assign({}, PRESETS[0].v);
    o.falloff = 5;
    o.preset = 0; o.quality = 1; o.original = 0; o.combine = false; o.auto = true;
    o.seed = randomSeed();
    return o;
  }

  function loadSettings() {
    const o = defaults();
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (saved) for (const k of Object.keys(o)) if (k in saved) o[k] = saved[k];
    } catch (e) { /* ignore broken settings */ }
    return o;
  }

  function saveSettings() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(readUi())); } catch (e) { /* ignore */ }
  }

  function randomSeed() {
    return Math.floor(Math.random() * 99999) + 1;
  }

  function signature(o) {
    return JSON.stringify([KEYS.map((k) => o[k]), o.quality, o.combine, o.seed]);
  }

  function setStatus(text, isError) {
    const el = $('status');
    el.textContent = text;
    el.classList.toggle('error', !!isError);
  }

  function setProgress(f) {
    $('bar').style.width = Math.round(Math.max(0, Math.min(1, f)) * 100) + '%';
  }

  /* ---------- geometry ---------- */

  // Appends the points of the segment from point i to point j (excluding the
  // start point) to out. p: [ax, ay, lx, ly, rx, ry, ...]
  function pushSegment(out, p, i, j, step, skipEnd) {
    const a = i * 6, b = j * 6;
    const ax = p[a], ay = p[a + 1], c1x = p[a + 4], c1y = p[a + 5];
    const c2x = p[b + 2], c2y = p[b + 3], bx = p[b], by = p[b + 1];
    if (c1x === ax && c1y === ay && c2x === bx && c2y === by) {
      if (!skipEnd) out.push(bx, by);
      return;
    }
    const len = Math.hypot(c1x - ax, c1y - ay) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(bx - c2x, by - c2y);
    const steps = Math.min(200, Math.max(2, Math.ceil(len / step)));
    for (let s = 1; s <= steps; s++) {
      if (skipEnd && s === steps) break;
      const t = s / steps, mt = 1 - t;
      const w0 = mt * mt * mt, w1 = 3 * mt * mt * t, w2 = 3 * mt * t * t, w3 = t * t * t;
      out.push(w0 * ax + w1 * c1x + w2 * c2x + w3 * bx, w0 * ay + w1 * c1y + w2 * c2y + w3 * by);
    }
  }

  // whole path -> flat polyline [x, y, ...]
  function flatten(p, closed, step) {
    const n = p.length / 6;
    const out = [];
    if (!n) return out;
    out.push(p[0], p[1]);
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) pushSegment(out, p, i, (i + 1) % n, step, closed && i === segs - 1);
    return out;
  }

  // Selected anchors and the segments between two selected anchors, used to
  // limit the effect. Returns null when the whole unit is selected.
  function focusOf(unit, step) {
    let total = 0, selected = 0;
    for (const rec of unit.recs) {
      for (const path of rec.paths) {
        const q = path.q || [];
        total += path.p.length / 6;
        for (const v of q) selected += v ? 1 : 0;
      }
    }
    if (selected === 0 || selected === total) return null;
    const focus = [];
    for (const rec of unit.recs) {
      for (const path of rec.paths) {
        const q = path.q || [];
        const n = path.p.length / 6;
        const segs = path.c ? n : n - 1;
        for (let i = 0; i < n; i++) if (q[i]) focus.push([path.p[i * 6], path.p[i * 6 + 1]]);
        for (let i = 0; i < segs; i++) {
          const j = (i + 1) % n;
          if (!q[i] || !q[j]) continue;
          const seg = [path.p[i * 6], path.p[i * 6 + 1]];
          pushSegment(seg, path.p, i, j, step, false);
          focus.push(seg);
        }
      }
    }
    return focus;
  }

  function unitToShapes(unit) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const rec of unit.recs) {
      for (const path of rec.paths) {
        for (let i = 0; i < path.p.length; i += 6) {
          minX = Math.min(minX, path.p[i]); maxX = Math.max(maxX, path.p[i]);
          minY = Math.min(minY, path.p[i + 1]); maxY = Math.max(maxY, path.p[i + 1]);
        }
      }
    }
    const step = Math.max(Math.max(maxX - minX, maxY - minY) / 1200, 0.03 * MM);
    const shapes = { fills: [], strokes: [] };
    for (const rec of unit.recs) {
      const polys = [];
      for (const path of rec.paths) {
        const pts = flatten(path.p, !!path.c, step);
        if (rec.f && pts.length >= 6) polys.push(pts);
        if (rec.s > 0 && pts.length >= 2) shapes.strokes.push({ pts, closed: !!path.c, width: rec.s });
      }
      if (polys.length) shapes.fills.push(polys);
    }
    shapes.focus = focusOf(unit, step);
    return shapes;
  }

  function engineParams(o, seedOffset) {
    return {
      bleed: o.bleed * MM,
      uneven: o.uneven / 100,
      irregular: o.irregular / 100,
      feather: o.feather / 100,
      halo: o.halo / 100,
      kasure: o.kasure / 100,
      angle: o.angle,
      bristle: o.bristle / 100,
      rough: o.rough / 100,
      grain: o.grain / 100,
      scale: o.scale / 100,
      falloff: o.falloff * MM,
      res: RES[o.quality] || 320,
      seed: o.seed + seedOffset
    };
  }

  // Upper bound of numbers per evalScript call. One huge script string can
  // stall or crash Illustrator, so geometry is sent in pieces.
  const CHUNK_NUMS = 12000;

  // loops of [[x, y], ...] -> list of ExtendScript array literals of flat arrays
  function loopChunks(loops) {
    const chunks = [];
    let parts = [], count = 0;
    for (const l of loops || []) {
      if (l.length < 3) continue;
      const nums = new Array(l.length * 2);
      for (let k = 0; k < l.length; k++) {
        nums[k * 2] = Math.round(l[k][0] * 100) / 100;
        nums[k * 2 + 1] = Math.round(l[k][1] * 100) / 100;
      }
      if (count && count + nums.length > CHUNK_NUMS) {
        chunks.push('[' + parts.join(',') + ']');
        parts = [];
        count = 0;
      }
      parts.push('[' + nums.join(',') + ']');
      count += nums.length;
    }
    if (parts.length) chunks.push('[' + parts.join(',') + ']');
    return chunks;
  }

  // Creates one "Ink Bleed" group; returns 1 if it was kept.
  async function buildUnit(index, out, haloOpacity) {
    const layers = [['Halo outer', haloOpacity, out.halo], ['Halo inner', haloOpacity, out.haloIn], ['Core', 100, out.core]];
    await callHost(`inkb_buildStart(${index})`);
    try {
      for (const [name, opacity, loops] of layers) {
        for (const chunk of loopChunks(loops)) {
          await callHost(`inkb_buildAdd(${JSON.stringify(name)},${opacity},${chunk})`);
        }
      }
      return Number(await callHost('inkb_buildEnd()')) || 0;
    } catch (err) {
      try { await callHost('inkb_buildAbort()'); } catch (e) { /* already reported */ }
      throw err;
    }
  }

  const nextFrame = () => new Promise((r) => setTimeout(r, 0));

  /* ---------- run ---------- */

  let busy = false;
  let pending = null;
  let previewSig = null;

  function setBusy(b) {
    busy = b;
    $('btn-preview').disabled = b;
    $('btn-apply').disabled = b;
  }

  async function run(kind) {
    if (busy) { pending = kind; return; }
    setBusy(true);
    const o = readUi();
    const sig = signature(o);
    const t0 = performance.now();
    let computeMs = 0, buildMs = 0;
    try {
      const count = Number(await callHost('inkb_begin()'));

      if (kind === 'apply' && previewSig === sig && (await callHost('inkb_hasPreview()')) === '1') {
        const n = await callHost(`inkb_finalize(${o.original})`);
        previewSig = null;
        setStatus(`適用しました（${n} 件）。`);
        return;
      }

      setStatus(`読み込み中…（${count} 個）`);
      setProgress(0.02);
      const data = JSON.parse(await callHost(`inkb_collect(${o.combine ? 1 : 0})`));
      const units = data.units;
      const haloOpacity = Math.round(12 + 20 * (o.halo / 100));
      let made = 0;
      for (let i = 0; i < units.length; i++) {
        setStatus(`処理中 ${i + 1} / ${units.length}`);
        await nextFrame();
        const shapes = unitToShapes(units[i]);
        if (!shapes.fills.length && !shapes.strokes.length) continue;
        let t = performance.now();
        const out = ENGINE.generate(shapes, engineParams(o, i * 7919));
        computeMs += performance.now() - t;
        setProgress((i + 0.5) / units.length);
        if (!out) continue;
        t = performance.now();
        made += await buildUnit(i, out, haloOpacity);
        buildMs += performance.now() - t;
        setProgress((i + 1) / units.length);
      }

      const timing = `計算 ${(computeMs / 1000).toFixed(1)} 秒 ／ パス作成 ${(buildMs / 1000).toFixed(1)} 秒 ／ 合計 ${((performance.now() - t0) / 1000).toFixed(1)} 秒`;
      const skipped = data.skipped ? `\n対象外の要素: ${data.skipped} 個（画像・シンボルなど）` : '';
      if (kind === 'preview') {
        await callHost(`inkb_showPreview(${o.original})`);
        previewSig = sig;
        setStatus(`プレビュー中（${made} 件）。「適用」で確定、「取り消し」で元に戻します。\n${timing}${skipped}`);
      } else {
        const n = await callHost(`inkb_finalize(${o.original})`);
        previewSig = null;
        setStatus(`適用しました（${n} 件）。\n${timing}${skipped}`);
      }
    } catch (err) {
      setStatus(hostMessage(err), true);
    } finally {
      setProgress(0);
      setBusy(false);
      if (pending) {
        const next = pending;
        pending = null;
        run(next);
      }
    }
  }

  async function cancel() {
    pending = null;
    try {
      await callHost('inkb_cancel()');
      previewSig = null;
      setStatus('プレビューを取り消しました。');
    } catch (err) {
      setStatus(hostMessage(err), true);
    }
  }

  let autoTimer = null;
  function onUserChange() {
    $('preset').value = String(CUSTOM);
    settingsChanged();
  }

  async function settingsChanged() {
    saveSettings();
    if (!$('auto').checked) return;
    // auto-preview only refreshes a preview that is already showing
    if (!previewSig) return;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => run('preview'), 450);
  }

  /* ---------- init ---------- */

  function init() {
    applyTheme();
    const sel = $('preset');
    PRESETS.forEach((p, i) => sel.add(new Option(p.name, String(i))));
    sel.add(new Option('カスタム', String(CUSTOM)));
    buildSliders();
    writeUi(loadSettings());

    sel.addEventListener('change', () => { applyPreset(Number(sel.value)); settingsChanged(); });
    for (const id of ['quality', 'combine', 'seed']) $(id).addEventListener('change', settingsChanged);
    for (const id of ['original', 'auto']) $(id).addEventListener('change', saveSettings);
    $('shuffle').addEventListener('click', () => { $('seed').value = String(randomSeed()); settingsChanged(); });
    $('btn-preview').addEventListener('click', () => run('preview'));
    $('btn-apply').addEventListener('click', () => run('apply'));
    $('btn-cancel').addEventListener('click', cancel);

    if (window.__adobe_cep__) {
      window.__adobe_cep__.invokeSync('setPanelFlyoutMenu',
        '<Menu><MenuItem Id="reload" Label="パネルを再読み込み（開発用）"/></Menu>');
      window.__adobe_cep__.addEventListener('com.adobe.csxs.events.flyoutMenuClicked', () => location.reload());
    }
  }

  init();
})();
