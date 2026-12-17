#target illustrator

/*
  Ink bleed / dry-brush (kasure) effect for selected objects (standalone).
  The CEP panel in ink-bleed-panel/ is much faster; this script is kept for
  use without installing the panel. Both share ink-bleed-panel/js/ink-engine.js.
*/

//@include "ink-bleed-panel/js/ink-engine.js"


/* =====================================================================
   Illustrator side
   ===================================================================== */

function inkBleedMain() {
    var SCRIPT_TITLE = "インクの滲み・かすれ v1.0";
    var MM = INKBLEED_ENGINE.MM;
    var SETTINGS_FILE = new File(Folder.userData + "/InkBleedKasure_settings.txt");

    if (app.documents.length === 0) {
        alert("ドキュメントを開いてから実行してください。");
        return;
    }
    var doc = app.activeDocument;
    var sel = doc.selection;
    if (!sel || sel.typename === "TextRange" || sel.length === 0) {
        alert("効果をかけるオブジェクトを選択してから実行してください。\n（テキスト編集中の場合は選択ツールに切り替えてください）");
        return;
    }
    var targets = [];
    var si;
    for (si = 0; si < sel.length; si++) targets.push(sel[si]);

    /* ---------- presets / settings ---------- */

    var KEYS = ["bleed", "uneven", "feather", "halo", "kasure", "angle", "bristle", "rough", "grain", "scale"];
    var PRESETS = [
        { name: "墨の滲み（和紙）", v: { bleed: 0.8, uneven: 60, feather: 70, halo: 60, kasure: 0, angle: 0, bristle: 50, rough: 45, grain: 10, scale: 100 } },
        { name: "筆のかすれ", v: { bleed: 0.15, uneven: 30, feather: 10, halo: 15, kasure: 70, angle: 0, bristle: 55, rough: 50, grain: 20, scale: 100 } },
        { name: "滲み＋かすれ（筆致）", v: { bleed: 0.5, uneven: 50, feather: 45, halo: 40, kasure: 45, angle: 0, bristle: 50, rough: 45, grain: 15, scale: 100 } },
        { name: "万年筆のフェザリング", v: { bleed: 0.25, uneven: 40, feather: 90, halo: 25, kasure: 0, angle: 0, bristle: 50, rough: 25, grain: 0, scale: 60 } },
        { name: "ゴム印・スタンプ", v: { bleed: 0.1, uneven: 25, feather: 0, halo: 0, kasure: 15, angle: 0, bristle: 80, rough: 35, grain: 55, scale: 100 } },
        { name: "ほんのり滲み", v: { bleed: 0.3, uneven: 40, feather: 30, halo: 30, kasure: 0, angle: 0, bristle: 50, rough: 30, grain: 0, scale: 100 } }
    ];

    var settings = {
        preset: 0, quality: 1, original: 0, combine: false,
        seed: Math.floor(Math.random() * 99999) + 1
    };
    var vk;
    for (vk = 0; vk < KEYS.length; vk++) settings[KEYS[vk]] = PRESETS[0].v[KEYS[vk]];
    loadSettings(settings);

    /* ---------- dialog ---------- */

    var previewGroups = [];
    var previewSig = null;
    var previewDone = [];
    var hiddenState = [];
    for (si = 0; si < targets.length; si++) {
        try { hiddenState.push(targets[si].hidden); } catch (e0) { hiddenState.push(false); }
    }

    var dlg = new Window("dialog", SCRIPT_TITLE);
    dlg.orientation = "column";
    dlg.alignChildren = ["fill", "top"];

    var gPreset = dlg.add("group");
    gPreset.add("statictext", undefined, "プリセット:");
    var presetNames = [];
    for (vk = 0; vk < PRESETS.length; vk++) presetNames.push(PRESETS[vk].name);
    presetNames.push("カスタム");
    var ddPreset = gPreset.add("dropdownlist", undefined, presetNames);
    ddPreset.preferredSize.width = 230;

    var applyingPreset = false;
    var ctrls = {};

    function addSlider(parent, key, label, min, max, decimals, unit) {
        var g = parent.add("group");
        g.orientation = "row";
        g.alignChildren = ["left", "center"];
        var st = g.add("statictext", undefined, label);
        st.preferredSize.width = 120;
        var sl = g.add("slider", undefined, settings[key], min, max);
        sl.preferredSize.width = 190;
        var et = g.add("edittext", undefined, "");
        et.characters = 5;
        g.add("statictext", undefined, unit || "");
        function fmt(v) { return decimals > 0 ? v.toFixed(decimals) : String(Math.round(v)); }
        var c = {
            get: function () { return Number(fmt(sl.value)); },
            set: function (v) {
                if (v < min) v = min;
                if (v > max) v = max;
                sl.value = v;
                et.text = fmt(v);
            }
        };
        sl.onChanging = function () {
            et.text = fmt(sl.value);
            markCustom();
        };
        et.onChange = function () {
            var n = Number(et.text);
            if (isNaN(n)) n = sl.value;
            c.set(n);
            markCustom();
        };
        c.set(settings[key]);
        ctrls[key] = c;
        return c;
    }

    function markCustom() {
        if (!applyingPreset) ddPreset.selection = PRESETS.length;
    }

    var pBleed = dlg.add("panel", undefined, "滲み");
    pBleed.alignChildren = ["fill", "top"];
    addSlider(pBleed, "bleed", "滲み幅", 0, 5, 2, "mm");
    addSlider(pBleed, "uneven", "滲みのムラ", 0, 100, 0, "");
    addSlider(pBleed, "feather", "繊維状の広がり", 0, 100, 0, "");
    addSlider(pBleed, "halo", "外側の淡い滲み", 0, 100, 0, "");

    var pKasure = dlg.add("panel", undefined, "かすれ");
    pKasure.alignChildren = ["fill", "top"];
    addSlider(pKasure, "kasure", "かすれ量", 0, 100, 0, "");
    addSlider(pKasure, "angle", "筆の進む方向", 0, 359, 0, "°");
    addSlider(pKasure, "bristle", "筆跡の細かさ", 0, 100, 0, "");

    var pTex = dlg.add("panel", undefined, "質感");
    pTex.alignChildren = ["fill", "top"];
    addSlider(pTex, "rough", "輪郭のゆらぎ", 0, 100, 0, "");
    addSlider(pTex, "grain", "紙の粒状感", 0, 100, 0, "");
    addSlider(pTex, "scale", "テクスチャの大きさ", 25, 400, 0, "%");

    var pOut = dlg.add("panel", undefined, "出力");
    pOut.alignChildren = ["left", "top"];
    var gQ = pOut.add("group");
    gQ.add("statictext", undefined, "精細さ:");
    var ddQuality = gQ.add("dropdownlist", undefined, ["速い", "標準", "高精細（時間がかかります）"]);
    ddQuality.selection = settings.quality;
    var gO = pOut.add("group");
    gO.add("statictext", undefined, "元のオブジェクト:");
    var ddOrig = gO.add("dropdownlist", undefined, ["非表示にする", "そのまま残す", "削除する"]);
    ddOrig.selection = settings.original;
    var cbCombine = pOut.add("checkbox", undefined, "選択全体を1つとして処理（文字列のかすれを連続させる）");
    cbCombine.value = settings.combine;
    var gSeed = pOut.add("group");
    gSeed.add("statictext", undefined, "ランダムシード:");
    var etSeed = gSeed.add("edittext", undefined, String(settings.seed));
    etSeed.characters = 7;
    var btnShuffle = gSeed.add("button", undefined, "別の形にする");

    var gStatus = dlg.add("group");
    gStatus.orientation = "column";
    gStatus.alignChildren = ["fill", "top"];
    var stStatus = gStatus.add("statictext", undefined, "対象: " + targets.length + " 個");
    var pbar = gStatus.add("progressbar", undefined, 0, 100);
    pbar.preferredSize.height = 6;

    var gBtn = dlg.add("group");
    gBtn.alignment = ["right", "top"];
    var btnPreview = gBtn.add("button", undefined, "プレビュー");
    var btnCancel = gBtn.add("button", undefined, "キャンセル", { name: "cancel" });
    var btnOk = gBtn.add("button", undefined, "OK", { name: "ok" });

    function applyPreset(idx) {
        if (idx < 0 || idx >= PRESETS.length) return;
        applyingPreset = true;
        for (var n = 0; n < KEYS.length; n++) ctrls[KEYS[n]].set(PRESETS[idx].v[KEYS[n]]);
        applyingPreset = false;
    }
    ddPreset.selection = settings.preset;
    ddPreset.onChange = function () {
        if (ddPreset.selection) applyPreset(ddPreset.selection.index);
    };

    btnShuffle.onClick = function () {
        etSeed.text = String(Math.floor(Math.random() * 99999) + 1);
        if (previewGroups.length) runPreview();
    };

    function readUi() {
        var o = {}, n;
        for (n = 0; n < KEYS.length; n++) o[KEYS[n]] = ctrls[KEYS[n]].get();
        o.preset = ddPreset.selection ? ddPreset.selection.index : PRESETS.length;
        o.quality = ddQuality.selection ? ddQuality.selection.index : 1;
        o.original = ddOrig.selection ? ddOrig.selection.index : 0;
        o.combine = cbCombine.value;
        var sd = Number(etSeed.text);
        o.seed = isNaN(sd) ? 1 : Math.abs(Math.round(sd));
        return o;
    }

    function signature(o) {
        var a = [], n;
        for (n = 0; n < KEYS.length; n++) a.push(o[KEYS[n]]);
        a.push(o.quality, o.combine, o.seed);
        return a.join("|");
    }

    function setProgress(f, msg) {
        pbar.value = Math.round(f * 100);
        if (msg) stStatus.text = msg;
        try { dlg.update(); } catch (e1) {}
    }

    function removePreview() {
        for (var n = 0; n < previewGroups.length; n++) {
            try { previewGroups[n].remove(); } catch (e2) {}
        }
        previewGroups = [];
        previewDone = [];
        previewSig = null;
        restoreHidden();
    }

    function restoreHidden() {
        for (var n = 0; n < targets.length; n++) {
            try { targets[n].hidden = hiddenState[n]; } catch (e3) {}
        }
    }

    function runPreview() {
        var o = readUi();
        removePreview();
        var res = runAll(doc, targets, o, setProgress);
        previewGroups = res.groups;
        previewDone = res.done;
        previewSig = signature(o);
        if (res.errors.length) alert(summaryText(res) + "\n\n" + res.errors.join("\n"));
        if (o.original !== 1) {
            for (var n = 0; n < res.done.length; n++) {
                try { res.done[n].hidden = true; } catch (e4) {}
            }
        }
        stStatus.text = summaryText(res);
        app.redraw();
    }

    btnPreview.onClick = function () {
        try {
            runPreview();
        } catch (err) {
            alert("プレビューに失敗しました。\n" + err);
        }
    };

    var dlgResult = dlg.show();
    var opts = readUi();

    if (dlgResult !== 1) {
        removePreview();
        app.redraw();
        return;
    }
    saveSettings(opts);

    var finalGroups, finalDone, result;
    if (previewGroups.length && previewSig === signature(opts)) {
        finalGroups = previewGroups;
        finalDone = previewDone;
        result = null;
        restoreHidden();
    } else {
        removePreview();
        var prog = new Window("palette", SCRIPT_TITLE);
        prog.alignChildren = ["fill", "top"];
        var pst = prog.add("statictext", undefined, "処理中…");
        pst.preferredSize.width = 320;
        var pb = prog.add("progressbar", undefined, 0, 100);
        prog.show();
        try {
            result = runAll(doc, targets, opts, function (f, msg) {
                pb.value = Math.round(f * 100);
                if (msg) pst.text = msg;
                try { prog.update(); } catch (e5) {}
            });
        } finally {
            prog.close();
        }
        finalGroups = result.groups;
        finalDone = result.done;
    }

    // only originals whose effect was actually created are hidden / removed
    for (si = 0; si < finalDone.length; si++) {
        try {
            if (opts.original === 0) finalDone[si].hidden = true;
            else if (opts.original === 2) finalDone[si].remove();
        } catch (e6) {}
    }

    try {
        doc.selection = null;
        for (si = 0; si < finalGroups.length; si++) finalGroups[si].selected = true;
    } catch (e7) {}
    app.redraw();

    if (result && result.errors.length) {
        alert(summaryText(result) + "\n\n" + result.errors.join("\n"));
    } else if (result && result.skipped) {
        alert(summaryText(result));
    }

    /* ---------- generation ---------- */

    function summaryText(res) {
        var t = "完了: " + res.groups.length + " 件";
        if (res.skipped) t += " ／ 対象外の要素: " + res.skipped + " 個（画像・シンボルなど）";
        if (res.errors.length) t += " ／ エラー: " + res.errors.length + " 件";
        return t;
    }

    function engineParams(o, seedOffset) {
        return {
            bleed: o.bleed * MM,
            uneven: o.uneven / 100,
            feather: o.feather / 100,
            halo: o.halo / 100,
            kasure: o.kasure / 100,
            angle: o.angle,
            bristle: o.bristle / 100,
            rough: o.rough / 100,
            grain: o.grain / 100,
            scale: o.scale / 100,
            res: [200, 320, 480][o.quality],
            seed: o.seed + seedOffset
        };
    }

    function runAll(doc, targets, o, report) {
        var res = { groups: [], done: [], skipped: 0, errors: [] };
        var units = [], n;
        if (o.combine) {
            units.push(targets);
        } else {
            for (n = 0; n < targets.length; n++) units.push([targets[n]]);
        }
        for (n = 0; n < units.length; n++) {
            var unit = units[n];
            var label = "処理中 " + (n + 1) + " / " + units.length;
            report(0, label);
            var temps = [];
            var grp = null;
            try {
                var shapes = { fills: [], strokes: [], color: null };
                var flatStep = flattenStep(unit);
                var ctx = { temps: temps, skipped: 0, step: flatStep };
                for (var u = 0; u < unit.length; u++) collectItem(unit[u], shapes, ctx);
                res.skipped += ctx.skipped;
                removeTemps(temps);
                temps = [];
                if (!shapes.fills.length && !shapes.strokes.length) continue;

                var out = INKBLEED_ENGINE.generate(shapes, engineParams(o, n * 7919), function (f) {
                    report((n + f * 0.85) / units.length, label);
                });
                if (!out) continue;
                report((n + 0.9) / units.length, label + "（パスを作成中）");
                grp = buildOutput(unit[0], out, shapes.color || defaultBlack(doc), o);
                if (grp) {
                    res.groups.push(grp);
                    for (u = 0; u < unit.length; u++) res.done.push(unit[u]);
                }
            } catch (err) {
                removeTemps(temps);
                if (grp) { try { grp.remove(); } catch (e8) {} }
                res.errors.push((n + 1) + ": " + err + (err.line ? " (line " + err.line + ")" : ""));
            }
        }
        report(1);
        return res;
    }

    function removeTemps(temps) {
        for (var t = 0; t < temps.length; t++) {
            try { temps[t].remove(); } catch (e9) {}
        }
    }

    function flattenStep(items) {
        var w = 0, n, gb;
        for (n = 0; n < items.length; n++) {
            try {
                gb = items[n].geometricBounds;
                w = Math.max(w, Math.abs(gb[2] - gb[0]), Math.abs(gb[1] - gb[3]));
            } catch (e10) {}
        }
        return Math.max(w / 1200, 0.03 * MM);
    }

    function collectItem(item, shapes, ctx) {
        var n;
        try { if (item.hidden) return; } catch (e11) {}
        switch (item.typename) {
            case "PathItem":
                addPath(item, item, shapes, ctx);
                break;
            case "CompoundPathItem":
                if (item.pathItems.length === 0) break;
                var styleSrc = item.pathItems[0];
                var polys = [];
                for (n = 0; n < item.pathItems.length; n++) {
                    var p = item.pathItems[n];
                    var pts = flattenPath(p, ctx.step);
                    if (styleSrc.filled && pts.length >= 6) polys.push(pts);
                    if (styleSrc.stroked && styleSrc.strokeWidth > 0 && pts.length >= 2) {
                        shapes.strokes.push({ pts: pts, closed: p.closed, width: styleSrc.strokeWidth });
                    }
                }
                if (polys.length) shapes.fills.push(polys);
                pickColor(styleSrc, shapes);
                break;
            case "GroupItem":
                for (n = 0; n < item.pageItems.length; n++) collectItem(item.pageItems[n], shapes, ctx);
                break;
            case "TextFrame":
                var dup = item.duplicate();
                var outlined = dup.createOutline();
                ctx.temps.push(outlined);
                collectItem(outlined, shapes, ctx);
                break;
            default:
                ctx.skipped++;
        }
    }

    function addPath(p, styleSrc, shapes, ctx) {
        if (p.guides || p.clipping) return;
        var pts = flattenPath(p, ctx.step);
        if (pts.length < 2) return;
        if (styleSrc.filled && pts.length >= 6) shapes.fills.push([pts]);
        if (styleSrc.stroked && styleSrc.strokeWidth > 0) {
            shapes.strokes.push({ pts: pts, closed: p.closed, width: styleSrc.strokeWidth });
        }
        pickColor(styleSrc, shapes);
    }

    function pickColor(p, shapes) {
        if (shapes.color) return;
        try {
            if (p.filled) shapes.color = p.fillColor;
            else if (p.stroked) shapes.color = p.strokeColor;
        } catch (e12) {}
        if (shapes.color && shapes.color.typename === "NoColor") shapes.color = null;
    }

    function flattenPath(p, step) {
        var pp = p.pathPoints, n = pp.length, A = [], L = [], Rr = [], i;
        for (i = 0; i < n; i++) {
            var pt = pp[i];
            A.push(pt.anchor);
            L.push(pt.leftDirection);
            Rr.push(pt.rightDirection);
        }
        var out = [];
        if (n === 0) return out;
        out.push(A[0][0], A[0][1]);
        var segs = p.closed ? n : n - 1;
        for (i = 0; i < segs; i++) {
            var a = A[i], c1 = Rr[i], c2 = L[(i + 1) % n], b = A[(i + 1) % n];
            var last = p.closed && i === segs - 1;
            var straight = c1[0] === a[0] && c1[1] === a[1] && c2[0] === b[0] && c2[1] === b[1];
            if (straight) {
                if (!last) out.push(b[0], b[1]);
                continue;
            }
            var len = dist2(a, c1) + dist2(c1, c2) + dist2(c2, b);
            var steps = Math.ceil(len / step);
            if (steps < 2) steps = 2;
            if (steps > 200) steps = 200;
            for (var s = 1; s <= steps; s++) {
                if (last && s === steps) break;
                var t = s / steps, mt = 1 - t;
                var w0 = mt * mt * mt, w1 = 3 * mt * mt * t, w2 = 3 * mt * t * t, w3 = t * t * t;
                out.push(w0 * a[0] + w1 * c1[0] + w2 * c2[0] + w3 * b[0],
                         w0 * a[1] + w1 * c1[1] + w2 * c2[1] + w3 * b[1]);
            }
        }
        return out;
    }

    function dist2(a, b) {
        var dx = a[0] - b[0], dy = a[1] - b[1];
        return Math.sqrt(dx * dx + dy * dy);
    }

    function defaultBlack(doc) {
        if (doc.documentColorSpace === DocumentColorSpace.CMYK) {
            var c = new CMYKColor();
            c.black = 100;
            return c;
        }
        var r = new RGBColor();
        r.red = 0; r.green = 0; r.blue = 0;
        return r;
    }

    function buildOutput(anchorItem, out, color, o) {
        if (!out.core.length && !out.halo.length) return null;
        var grp = anchorItem.parent.groupItems.add();
        grp.move(anchorItem, ElementPlacement.PLACEBEFORE);
        grp.name = "Ink Bleed";
        // two stacked multiplied halos give a soft dark-to-light falloff
        var haloOpacity = 12 + 20 * (o.halo / 100);
        var layers = [[out.halo, "Halo outer"], [out.haloIn, "Halo inner"]];
        for (var n = 0; n < layers.length; n++) {
            if (!layers[n][0] || !layers[n][0].length) continue;
            var h = makeCompound(grp, layers[n][0], color);
            h.name = layers[n][1];
            h.opacity = haloOpacity;
            h.blendingMode = BlendModes.MULTIPLY;
        }
        if (out.core.length) {
            var c = makeCompound(grp, out.core, color);
            c.name = "Core";
        }
        return grp;
    }

    function makeCompound(container, loops, color) {
        var cp = container.compoundPathItems.add();
        var n, p;
        for (n = 0; n < loops.length; n++) {
            p = cp.pathItems.add();
            p.setEntirePath(loops[n]);
            p.closed = true;
        }
        for (n = 0; n < cp.pathItems.length; n++) {
            p = cp.pathItems[n];
            p.stroked = false;
            p.filled = true;
            p.fillColor = color;
            p.evenodd = true;
        }
        return cp;
    }

    /* ---------- settings file ---------- */

    function loadSettings(target) {
        if (!SETTINGS_FILE.exists) return;
        try {
            SETTINGS_FILE.encoding = "UTF-8";
            SETTINGS_FILE.open("r");
            while (!SETTINGS_FILE.eof) {
                var line = SETTINGS_FILE.readln();
                var eq = line.indexOf("=");
                if (eq < 1) continue;
                var key = line.substring(0, eq), val = line.substring(eq + 1);
                if (!target.hasOwnProperty(key)) continue;
                if (key === "combine") target[key] = (val === "true");
                else if (!isNaN(Number(val))) target[key] = Number(val);
            }
        } catch (e13) {
        } finally {
            try { SETTINGS_FILE.close(); } catch (e14) {}
        }
        if (target.preset > PRESETS.length) target.preset = 0;
        if (target.quality < 0 || target.quality > 2) target.quality = 1;
        if (target.original < 0 || target.original > 2) target.original = 0;
    }

    function saveSettings(o) {
        try {
            SETTINGS_FILE.encoding = "UTF-8";
            SETTINGS_FILE.open("w");
            for (var key in o) {
                if (o.hasOwnProperty(key)) SETTINGS_FILE.writeln(key + "=" + o[key]);
            }
        } catch (e15) {
        } finally {
            try { SETTINGS_FILE.close(); } catch (e16) {}
        }
    }
}

if (typeof app !== "undefined" && typeof Window !== "undefined") {
    inkBleedMain();
}
