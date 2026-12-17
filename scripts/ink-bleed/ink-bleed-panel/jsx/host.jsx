/*
  Ink Bleed panel - Illustrator side (ES3).
  The panel does all heavy computation; these functions only read the
  selected artwork and write the generated paths back.
  Every function returns "OK:..." or "ERR:<reason>".
*/

function inkb_session() {
    var s = $.global.inkb_sess;
    if (!s) return null;
    try {
        if (app.documents.length === 0 || s.doc !== app.activeDocument) {
            $.global.inkb_sess = null;
            return null;
        }
        // a target that was deleted by the user throws on access
        for (var i = 0; i < s.targets.length; i++) var t = s.targets[i].typename;
    } catch (e) {
        $.global.inkb_sess = null;
        return null;
    }
    return s;
}

function inkb_err(e) {
    return "ERR:" + String(e && e.message ? e.message : e).replace(/[\r\n]+/g, " ") +
        (e && e.line ? " (line " + e.line + ")" : "");
}

// Starts a session on the current selection, or keeps the running one.
function inkb_begin() {
    try {
        var s = inkb_session();
        if (s) return "OK:" + s.targets.length;
        if (app.documents.length === 0) return "ERR:nodoc";
        var doc = app.activeDocument;
        var sel = doc.selection;
        if (!sel || sel.typename === "TextRange" || sel.length === 0) return "ERR:nosel";
        s = { doc: doc, targets: [], hidden: [], units: [], groups: [], done: [] };
        for (var i = 0; i < sel.length; i++) {
            s.targets.push(sel[i]);
            s.hidden.push(sel[i].hidden);
        }
        $.global.inkb_sess = s;
        return "OK:" + s.targets.length;
    } catch (e) {
        return inkb_err(e);
    }
}

function inkb_clearPreview(s) {
    var i;
    inkb_buildAbort();
    for (i = 0; i < s.groups.length; i++) {
        try { s.groups[i].remove(); } catch (e) {}
    }
    for (i = 0; i < s.targets.length; i++) {
        try { s.targets[i].hidden = s.hidden[i]; } catch (e2) {}
    }
    s.groups = [];
    s.done = [];
}

/*
  Removes any current preview and returns the geometry of the session's
  targets as JSON:
  {"units":[{"recs":[{"f":1,"s":0.5,"paths":[{"c":1,"p":[ax,ay,lx,ly,rx,ry,...],"q":[1,0,...]}]}]}],"skipped":0}
  f = filled, s = stroke width (0 = no stroke), p = anchor/left/right per point,
  q = 1 if the anchor point is selected (direct selection), per point.
*/
function inkb_collect(combine) {
    try {
        var s = inkb_session();
        if (!s) return "ERR:nosession";
        inkb_clearPreview(s);
        var unitsItems = [], i, j;
        if (combine) unitsItems.push(s.targets);
        else for (i = 0; i < s.targets.length; i++) unitsItems.push([s.targets[i]]);

        s.units = [];
        var out = [], skipped = 0;
        for (i = 0; i < unitsItems.length; i++) {
            var ctx = { recs: [], color: null, temps: [], skipped: 0, allSelected: false };
            try {
                for (j = 0; j < unitsItems[i].length; j++) inkb_collectItem(unitsItems[i][j], ctx);
            } finally {
                for (j = 0; j < ctx.temps.length; j++) {
                    try { ctx.temps[j].remove(); } catch (e3) {}
                }
            }
            skipped += ctx.skipped;
            s.units.push({ items: unitsItems[i], color: ctx.color });
            out.push('{"recs":[' + ctx.recs.join(",") + "]}");
        }
        return 'OK:{"units":[' + out.join(",") + '],"skipped":' + skipped + "}";
    } catch (e) {
        return inkb_err(e);
    }
}

function inkb_collectItem(item, ctx) {
    var n;
    try { if (item.hidden) return; } catch (e) {}
    switch (item.typename) {
        case "PathItem":
            if (item.guides || item.clipping) return;
            inkb_addRecord([item], item, ctx);
            break;
        case "CompoundPathItem":
            if (item.pathItems.length === 0) return;
            var paths = [];
            for (n = 0; n < item.pathItems.length; n++) paths.push(item.pathItems[n]);
            inkb_addRecord(paths, item.pathItems[0], ctx);
            break;
        case "GroupItem":
            for (n = 0; n < item.pageItems.length; n++) inkb_collectItem(item.pageItems[n], ctx);
            break;
        case "TextFrame":
            var outlined = item.duplicate().createOutline();
            ctx.temps.push(outlined);
            // a text frame is always selected as a whole
            var prevAll = ctx.allSelected;
            ctx.allSelected = true;
            try {
                inkb_collectItem(outlined, ctx);
            } finally {
                ctx.allSelected = prevAll;
            }
            break;
        default:
            ctx.skipped++;
    }
}

function inkb_addRecord(paths, style, ctx) {
    var filled = style.filled, sw = (style.stroked && style.strokeWidth > 0) ? style.strokeWidth : 0;
    if (!filled && !sw) return;
    var ps = [], i, j, pp, pt, nums, sel;
    for (i = 0; i < paths.length; i++) {
        pp = paths[i].pathPoints;
        nums = [];
        sel = [];
        for (j = 0; j < pp.length; j++) {
            pt = pp[j];
            nums.push(pt.anchor[0], pt.anchor[1], pt.leftDirection[0], pt.leftDirection[1],
                pt.rightDirection[0], pt.rightDirection[1]);
            sel.push(ctx.allSelected || pt.selected === PathPointSelection.ANCHORPOINT ? 1 : 0);
        }
        if (nums.length) {
            ps.push('{"c":' + (paths[i].closed ? 1 : 0) + ',"p":[' + nums.join(",") + '],"q":[' + sel.join(",") + "]}");
        }
    }
    if (!ps.length) return;
    ctx.recs.push('{"f":' + (filled ? 1 : 0) + ',"s":' + sw + ',"paths":[' + ps.join(",") + "]}");
    if (!ctx.color) {
        try {
            var c = filled ? style.fillColor : style.strokeColor;
            if (c && c.typename !== "NoColor") ctx.color = c;
        } catch (e) {}
    }
}

function inkb_black(doc) {
    if (doc.documentColorSpace === DocumentColorSpace.CMYK) {
        var c = new CMYKColor();
        c.black = 100;
        return c;
    }
    var r = new RGBColor();
    r.red = 0; r.green = 0; r.blue = 0;
    return r;
}

/*
  The generated geometry is sent in several small calls, because one very
  large evalScript string can stall or crash Illustrator:
    inkb_buildStart(unit) -> inkb_buildAdd(layer, opacity, loops) ... -> inkb_buildEnd()
  Layers must be sent bottom first ("Halo outer", "Halo inner", "Core").
*/
function inkb_buildStart(unitIndex) {
    try {
        var s = inkb_session();
        if (!s) return "ERR:nosession";
        inkb_buildAbort();
        var unit = s.units[unitIndex];
        if (!unit) return "ERR:nounit";
        var anchor = unit.items[0];
        var grp = anchor.parent.groupItems.add();
        grp.move(anchor, ElementPlacement.PLACEBEFORE);
        grp.name = "Ink Bleed";
        s.cur = { grp: grp, unit: unit, color: unit.color || inkb_black(s.doc), layers: {} };
        return "OK:0";
    } catch (e) {
        inkb_buildAbort();
        return inkb_err(e);
    }
}

// opacity < 100 makes the layer a multiplied halo.
function inkb_buildAdd(layerName, opacity, loops) {
    try {
        var s = inkb_session();
        if (!s || !s.cur) return "ERR:nosession";
        var cp = s.cur.layers[layerName];
        if (!cp) {
            cp = s.cur.grp.compoundPathItems.add();
            cp.name = layerName;
            if (opacity < 100) {
                cp.opacity = opacity;
                cp.blendingMode = BlendModes.MULTIPLY;
            }
            s.cur.layers[layerName] = cp;
        }
        var n, p, l, k, pts, added = 0;
        for (n = 0; n < loops.length; n++) {
            l = loops[n];
            pts = [];
            for (k = 0; k + 1 < l.length; k += 2) pts.push([l[k], l[k + 1]]);
            if (pts.length < 3) continue;
            p = cp.pathItems.add();
            p.setEntirePath(pts);
            p.closed = true;
            p.stroked = false;
            p.filled = true;
            p.fillColor = s.cur.color;
            p.evenodd = true;
            added++;
        }
        return "OK:" + added;
    } catch (e) {
        inkb_buildAbort();
        return inkb_err(e);
    }
}

function inkb_buildEnd() {
    try {
        var s = inkb_session();
        if (!s || !s.cur) return "ERR:nosession";
        var cur = s.cur;
        s.cur = null;
        if (cur.grp.pageItems.length === 0) {
            cur.grp.remove();
            return "OK:0";
        }
        s.groups.push(cur.grp);
        for (var j = 0; j < cur.unit.items.length; j++) s.done.push(cur.unit.items[j]);
        return "OK:1";
    } catch (e) {
        inkb_buildAbort();
        return inkb_err(e);
    }
}

// Removes a group that was started but not finished.
function inkb_buildAbort() {
    var s = $.global.inkb_sess;
    if (s && s.cur) {
        try { s.cur.grp.remove(); } catch (e) {}
        s.cur = null;
    }
    return "OK:0";
}

// mode: 0 = hide originals, 1 = keep, 2 = delete (hidden while previewing)
function inkb_showPreview(mode) {
    try {
        var s = inkb_session();
        if (!s) return "ERR:nosession";
        if (mode !== 1) {
            for (var i = 0; i < s.done.length; i++) {
                try { s.done[i].hidden = true; } catch (e) {}
            }
        }
        app.redraw();
        return "OK:" + s.groups.length;
    } catch (e2) {
        return inkb_err(e2);
    }
}

function inkb_finalize(mode) {
    try {
        var s = inkb_session();
        if (!s) return "ERR:nosession";
        var i, n = s.groups.length;
        // only originals whose effect was created are hidden / removed
        if (mode === 1) {
            for (i = 0; i < s.targets.length; i++) {
                try { s.targets[i].hidden = s.hidden[i]; } catch (e) {}
            }
        } else {
            for (i = 0; i < s.done.length; i++) {
                try {
                    if (mode === 0) s.done[i].hidden = true;
                    else s.done[i].remove();
                } catch (e1) {}
            }
        }
        try {
            s.doc.selection = null;
            for (i = 0; i < s.groups.length; i++) s.groups[i].selected = true;
        } catch (e2) {}
        $.global.inkb_sess = null;
        app.redraw();
        return "OK:" + n;
    } catch (e3) {
        return inkb_err(e3);
    }
}

function inkb_cancel() {
    try {
        var s = inkb_session();
        if (s) inkb_clearPreview(s);
        $.global.inkb_sess = null;
        app.redraw();
        return "OK:0";
    } catch (e) {
        return inkb_err(e);
    }
}

function inkb_hasPreview() {
    var s = inkb_session();
    return "OK:" + (s && s.groups.length ? 1 : 0);
}
