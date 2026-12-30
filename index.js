/*
 * Quick Dock — SillyTavern UI extension
 *
 * One floating button instead of many. Tapping it opens
 *   • shortcuts — fanned out in an arc around the button (thumb reach), or in
 *     a grid. A shortcut is either a built-in jump (top message, latest
 *     message, latest bot reply) or any SillyTavern button, recorded by
 *     long-pressing it once; if that button lives inside a closed menu, the
 *     taps that opened the menu are replayed first;
 *   • a tray card — other extensions' floating buttons, moved in so they stop
 *     covering the chat (they keep working and keep their status).
 */

import { installThemePalette } from './theme-palette.js';
import { elName, fixedBreakers } from './layout-diagnostics.js';
import { floatColors, COLOR_MODE_LABELS } from './float-colors.js';

const MODULE = 'quick_dock';
const LOG = '[QuickDock]';
const VERSION = '1.6.4'; // keep in sync with manifest.json
const BASE_URL = new URL('.', import.meta.url);
const EDGE_MARGIN = 8;       // px between our UI and the screen edge
const LONG_PRESS_MS = 550;
const MOVE_TOLERANCE = 10;   // px a finger may wobble during a long press
const MAX_PATH = 3;          // menu-opening taps remembered per shortcut

// Arc geometry
const ARC_LABEL = 14;        // px, label height under a button
const ARC_LABEL_W = 64;      // px, widest a label may get
const ARC_REACH = 210;       // px from the launcher's centre; beyond this the thumb stops reaching — the rest go into the card
const ARC_MAX_RINGS = 4;

const DEFAULTS = Object.freeze({
    enabled: true,
    layout: 'arc',                   // 'arc' | 'grid'
    labelMode: 'show',               // 'show' | 'hide' | 'edit' (only while editing)
    size: 46,                        // launcher diameter
    itemSize: 46,                    // shortcut button diameter
    iconScale: 42,                   // icon size, % of its button
    iconColor: 'auto',               // see COLOR_SOURCES — 'auto' adapts to the theme palette and stays readable
    bgColor: 'auto',
    borderColor: 'auto',
    accentColor: 'auto',
    customColors: Object.freeze({ icon: '#ffffff', bg: '#1e1e28', border: '#777777', accent: '#e18a24', grad: '#7a5cff', cardText: '#dddddd', cardBg: '#1e1e28', cardBorder: '#777777' }),
    bgOpacity: 85,                   // % — button backgrounds
    idleOpacity: 100,                // % — launcher while the dock is closed
    blurPx: 12,
    blur: false,                     // backdrop blur (costs GPU)
    shadow: true,
    fx: 'ring',                      // hover/press effect, see FX
    shape: 'circle',                 // launcher + arc buttons, see SHAPES
    faceStyle: 'flat',               // see FACES
    gradColor: 'auto',               // second colour of the 'gradient' face
    borderWidth: 1,                  // px, 0–4
    borderStyle: 'solid',            // see BORDER_STYLES
    glow: 'none',                    // see GLOWS — a still glow in the accent colour
    iconFx: 'none',                  // see ICON_FX
    imageFit: 'fill',                // picture icons, see IMAGE_FITS
    imageScale: 100,                 // % — picture icons, 50–200
    cardTextColor: 'auto',           // the dock card (tray + grid + bar) — see COLOR_SOURCES
    cardBgColor: 'auto',
    cardBorderColor: 'auto',
    cardBgOpacity: 92,               // %
    cardBlurPx: 12,
    cardBlur: false,
    cardShadow: true,
    icon: 'fa-solid fa-bolt',
    columns: 4,
    trayColumns: 0,                  // floating buttons per row in the tray; 0 = as many as fit
    closeOnShortcut: true,
    closeOnTray: true,
    statusDot: true,
    pickbarBottom: false,
    builtinsSeeded: false,
    pos: Object.freeze({ x: 1, y: 0.8, edge: 'right' }),
    shortcuts: Object.freeze([]),    // { id, label, icon, sel, path } | { id, label, icon, builtin }
    tray: Object.freeze([]),         // { id, label, sel, proxy?, icon? } — proxy: the button stays where it is (hidden) and a stand-in icon in the card taps it
});

// 'auto' / 'auto_accent' adapt to the theme palette (float-colors.js): readable on the button's real
// background and recomputed on theme changes. The theme slots below are used as they are.
const COLOR_SOURCES = Object.freeze({
    auto: [COLOR_MODE_LABELS.auto, null],
    auto_accent: ['ปรับตามธีม · ใช้สีเน้น', null],
    body: ['ตัวอักษรหลัก (Main Text)', '--SmartThemeBodyColor'],
    em: ['ตัวเอียง (Italics)', '--SmartThemeEmColor'],
    underline: ['ขีดเส้นใต้ (Underline)', '--SmartThemeUnderlineColor'],
    quote: ['คำพูด (Quote)', '--SmartThemeQuoteColor'],
    tint: ['พื้นเบลอ (UI Background)', '--SmartThemeBlurTintColor'],
    chat: ['พื้นแชท (Chat Background)', '--SmartThemeChatTintColor'],
    border: ['ขอบ (UI Border)', '--SmartThemeBorderColor'],
    shadow: ['เงา (Shadow)', '--SmartThemeShadowColor'],
    custom: ['กำหนดเอง… (ใช้ทุกธีม)', null],
});
const COLOR_SLOTS = ['iconColor', 'bgColor', 'borderColor', 'accentColor', 'gradColor', 'cardTextColor', 'cardBgColor', 'cardBorderColor'];
// the theme slots that were the defaults before 1.6 — unchanged settings move to the adaptive mode once
const OLD_DEFAULT_COLORS = Object.freeze({ iconColor: 'body', bgColor: 'tint', borderColor: 'border', accentColor: 'quote', gradColor: 'quote', cardTextColor: 'body', cardBgColor: 'tint', cardBorderColor: 'border' });

// Hover (mouse) / press (touch) effects — only colour, outline or transform changes: no blur, no animated shadows.
const FX = Object.freeze({
    none: 'ไม่มี',
    ring: 'วงแหวนรอบปุ่ม',
    border: 'ขอบและไอคอนเปลี่ยนสี',
    tint: 'พื้นปุ่มอมสีเน้น',
    grow: 'ขยายขึ้นเล็กน้อย',
    press: 'ยุบลงตอนกด',
    lift: 'ลอยขึ้นเล็กน้อย',
});

// Button decoration. All static (no animation), so it costs no more GPU than the plain look.
const SHAPES = Object.freeze({
    circle: ['วงกลม', '50%'],
    squircle: ['สี่เหลี่ยมมนมาก', '32%'],
    rounded: ['สี่เหลี่ยมมน', '20%'],
    square: ['สี่เหลี่ยม', '6px'],
    leaf: ['ใบไม้', '50% 10%'],
    drop: ['หยดน้ำ', '50% 10% 50% 50%'],
});

const FACES = Object.freeze({
    flat: 'เรียบ',
    gradient: 'ไล่เฉดสี',
    glossy: 'มันวาว',
    glass: 'แก้วใส',
    raised: 'นูน 3 มิติ',
    inset: 'บุ๋มลง',
});

const BORDER_STYLES = Object.freeze({ solid: 'เส้นทึบ', dashed: 'เส้นประ', dotted: 'จุดไข่ปลา', double: 'เส้นคู่' });
const GLOWS = Object.freeze({ none: 'ไม่มี', soft: 'อ่อน ๆ', strong: 'เข้ม' });
const ICON_FX = Object.freeze({ none: 'ไม่มี', shadow: 'เงาไอคอน', glow: 'ไอคอนเรืองแสง' });
// 'fill': the picture covers the button, cut to its shape · 'bare': the picture is the button — no background, border or shadow · 'icon': sized like an icon
const IMAGE_FITS = Object.freeze({ fill: 'เต็มปุ่ม (ตามรูปทรงปุ่ม)', bare: 'แทนปุ่ม (ไม่มีพื้นปุ่ม)', icon: 'ขนาดเท่าไอคอน' });

// One-tap looks. `accentBorder`: the border takes the accent colour (neon).
const PRESETS = Object.freeze({
    classic: ['คลาสสิก (ค่าเริ่มต้น)', { shape: 'circle', faceStyle: 'flat', borderWidth: 1, borderStyle: 'solid', glow: 'none', iconFx: 'none', shadow: true, bgOpacity: 85 }],
    minimal: ['มินิมอล', { shape: 'squircle', faceStyle: 'flat', borderWidth: 0, borderStyle: 'solid', glow: 'none', iconFx: 'none', shadow: false }],
    glass: ['แก้วใส', { shape: 'circle', faceStyle: 'glass', borderWidth: 1, borderStyle: 'solid', glow: 'none', iconFx: 'shadow', shadow: true, bgOpacity: 45 }],
    candy: ['ลูกอมมันวาว', { shape: 'squircle', faceStyle: 'glossy', borderWidth: 1, borderStyle: 'solid', glow: 'none', iconFx: 'shadow', shadow: true, bgOpacity: 90 }],
    gradient: ['ไล่เฉดสี', { shape: 'rounded', faceStyle: 'gradient', borderWidth: 0, borderStyle: 'solid', glow: 'soft', iconFx: 'shadow', shadow: true, bgOpacity: 90 }],
    neon: ['นีออน', { shape: 'circle', faceStyle: 'flat', borderWidth: 2, borderStyle: 'solid', glow: 'strong', iconFx: 'glow', shadow: false, bgOpacity: 80, accentBorder: true }],
    raised: ['ปุ่มนูน', { shape: 'rounded', faceStyle: 'raised', borderWidth: 0, borderStyle: 'solid', glow: 'none', iconFx: 'shadow', shadow: true, bgOpacity: 100 }],
    leaf: ['ใบไม้', { shape: 'leaf', faceStyle: 'gradient', borderWidth: 1, borderStyle: 'solid', glow: 'none', iconFx: 'none', shadow: true, bgOpacity: 90 }],
    stamp: ['แสตมป์', { shape: 'square', faceStyle: 'inset', borderWidth: 2, borderStyle: 'dashed', glow: 'none', iconFx: 'none', shadow: false, bgOpacity: 95 }],
});

const BUILTINS = Object.freeze({
    top: { label: 'บนสุด', icon: 'fa-solid fa-angles-up', hint: 'ข้อความแรกของแชท' },
    last: { label: 'ล่าสุด', icon: 'fa-solid fa-angles-down', hint: 'ต้นข้อความล่าสุด' },
    lastBot: { label: 'บอทตอบ', icon: 'fa-solid fa-robot', hint: 'ต้นข้อความล่าสุดที่บอทตอบ' },
});

const ICONS = [ // slop-ok: emoji here are choices the user picks for their own buttons
    '⚡', '✨', '🌙', '🌸', '🍀', '🐱', '🐾', '💜', '🔮', '📖', '🎲', '☕', // slop-ok: user-picked icons
    'fa-solid fa-bolt', 'fa-solid fa-star', 'fa-solid fa-heart', 'fa-solid fa-bars', 'fa-solid fa-grip',
    'fa-solid fa-layer-group', 'fa-solid fa-wand-magic-sparkles', 'fa-solid fa-feather', 'fa-solid fa-pen-nib',
    'fa-solid fa-book', 'fa-solid fa-book-open', 'fa-solid fa-book-atlas', 'fa-solid fa-scroll', 'fa-solid fa-bookmark',
    'fa-solid fa-comment', 'fa-solid fa-comments', 'fa-solid fa-robot', 'fa-solid fa-user', 'fa-solid fa-face-smile',
    'fa-solid fa-cat', 'fa-solid fa-paw', 'fa-solid fa-dragon', 'fa-solid fa-ghost', 'fa-solid fa-moon',
    'fa-solid fa-sun', 'fa-solid fa-cloud', 'fa-solid fa-leaf', 'fa-solid fa-seedling', 'fa-solid fa-fire',
    'fa-solid fa-snowflake', 'fa-solid fa-gem', 'fa-solid fa-crown', 'fa-solid fa-dice', 'fa-solid fa-puzzle-piece',
    'fa-solid fa-gamepad', 'fa-solid fa-music', 'fa-solid fa-image', 'fa-solid fa-palette', 'fa-solid fa-sliders',
    'fa-solid fa-gear', 'fa-solid fa-plug', 'fa-solid fa-globe', 'fa-solid fa-magnifying-glass', 'fa-solid fa-rotate-right',
    'fa-solid fa-floppy-disk', 'fa-solid fa-clock-rotate-left', 'fa-solid fa-angles-up', 'fa-solid fa-angles-down',
    'fa-solid fa-reply', 'fa-solid fa-paper-plane', 'fa-solid fa-trash', 'fa-solid fa-circle-dot',
];

// ---------------------------------------------------------------- helpers

const ctx = () => SillyTavern.getContext();

function settings() {
    const ext = ctx().extensionSettings;
    if (!ext[MODULE]) ext[MODULE] = {};
    const s = ext[MODULE];
    if (s.labelMode === undefined && s.showLabels === false) s.labelMode = 'hide'; // 1.1 setting
    delete s.showLabels;
    if (s.cardBlur === undefined && s.blur !== undefined) s.cardBlur = !!s.blur; // before 1.4 one switch blurred buttons and card
    if (!s.adaptiveColors) { // 1.6: colours still on the old theme-slot defaults become adaptive
        s.adaptiveColors = true;
        for (const k of COLOR_SLOTS) if (s[k] === undefined || s[k] === OLD_DEFAULT_COLORS[k]) s[k] = DEFAULTS[k];
    }
    for (const k of COLOR_SLOTS) if (s[k] !== undefined && !COLOR_SOURCES[s[k]]) s[k] = DEFAULTS[k];
    for (const [k, v] of Object.entries(DEFAULTS)) {
        if (s[k] === undefined) s[k] = Array.isArray(v) ? [] : (v && typeof v === 'object') ? { ...v } : v;
    }
    s.blurPx = Number.isFinite(s.blurPx) ? clamp(Math.round(s.blurPx), 1, 30) : DEFAULTS.blurPx;
    s.cardBlurPx = Number.isFinite(s.cardBlurPx) ? clamp(Math.round(s.cardBlurPx), 1, 30) : DEFAULTS.cardBlurPx;
    if (!Array.isArray(s.shortcuts)) s.shortcuts = [];
    if (!Array.isArray(s.tray)) s.tray = [];
    s.customColors = { ...DEFAULTS.customColors, ...(s.customColors || {}) };
    if (!s.builtinsSeeded) {
        s.builtinsSeeded = true;
        const add = Object.keys(BUILTINS).filter(b => !s.shortcuts.some(x => x.builtin === b));
        s.shortcuts.unshift(...add.map(b => ({ id: `b_${b}`, builtin: b, label: BUILTINS[b].label, icon: BUILTINS[b].icon })));
    }
    return s;
}

const save = () => ctx().saveSettingsDebounced();

const toast = {
    ok: m => globalThis.toastr?.success(m, 'Quick Dock'),
    info: (m, o) => globalThis.toastr?.info(m, 'Quick Dock', o),
    warn: m => globalThis.toastr?.warning(m, 'Quick Dock'),
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const newId = p => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const wait = ms => new Promise(r => setTimeout(r, ms));

/** Layout viewport — does not shrink when the on-screen keyboard opens, so the launcher stays put. */
function viewportSize() {
    const de = document.documentElement;
    return { vw: de.clientWidth || window.innerWidth, vh: de.clientHeight || window.innerHeight };
}

/** The part of the page actually visible right now (above the keyboard), in fixed-position coordinates. */
function visibleArea() {
    const vv = window.visualViewport;
    const { vw, vh } = viewportSize();
    return vv ? { x: vv.offsetLeft, y: vv.offsetTop, w: vv.width, h: vv.height } : { x: 0, y: 0, w: vw, h: vh };
}

/** An uploaded picture (data: URL), a link, or a path on the SillyTavern server. */
const isImage = v => /^(data:image\/[\w+.-]+;base64,|https?:\/\/|\/[^/])/i.test(String(v ?? '').trim());

/** Picture → <img>; Font Awesome classes → <i>; anything else (emoji, a letter) → text. */
function iconHTML(icon) {
    const v = String(icon ?? '').trim();
    if (isImage(v)) return `<img class="qd_img" src="${esc(v)}" alt="" draggable="false" decoding="async">`;
    if (/(^|\s)fa-/.test(v)) return `<i class="${esc(v)}"></i>`;
    return `<span class="qd_emoji">${esc(v || '•')}</span>`;
}

function cleanIcon(v) {
    v = String(v ?? '').trim();
    if (isImage(v)) return v.startsWith('data:') ? v.replace(/\s+/g, '') : v.replace(/\s+/g, '%20').slice(0, 2000);
    if (/(^|\s)fa-/.test(v)) return v.replace(/[^\w\s-]/g, '').replace(/\s+/g, ' ');
    return v.slice(0, 8);
}

/** What the icon text box shows: an uploaded picture's data: URL is long and unreadable, so leave the box empty. */
function showIconInput(inp, icon) {
    const uploaded = String(icon ?? '').startsWith('data:');
    inp.value = uploaded ? '' : icon ?? '';
    inp.placeholder = uploaded ? 'ใช้รูปที่อัปโหลดอยู่ — พิมพ์หรือแตะไอคอนเพื่อเปลี่ยน' : 'อีโมจิ · fa-solid fa-star · ลิงก์รูป';
}

/**
 * A picture for a button, stored in the settings: small files (and GIFs, which would lose their
 * animation) as they are, anything bigger scaled down — buttons are at most 90px, 2× for sharp screens.
 */
async function imageToDataUrl(file) {
    const read = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
    if (!file.type.startsWith('image/')) throw new Error('ไม่ใช่ไฟล์รูป');
    if (file.size <= 40_000 || (file.type === 'image/gif' && file.size <= 300_000)) return await read(file);
    if (file.type === 'image/gif') throw new Error('GIF ใหญ่เกิน 300 KB');
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 180 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * k));
    canvas.height = Math.max(1, Math.round(bmp.height * k));
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const webp = canvas.toDataURL('image/webp', 0.9);
    return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
}

/** Wire an image button + hidden file input; `use` receives the data: URL. */
function wireImagePicker(btn, input, use) {
    btn.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
        const f = input.files?.[0];
        input.value = '';
        if (!f) return;
        try { use(await imageToDataUrl(f)); } catch (err) { toast.warn(`ใช้รูปนี้ไม่ได้: ${err?.message || err}`); }
    });
}

const iconGridHTML = () => ICONS.map(ic => `<div class="qd_ic" role="button" tabindex="0" data-icon="${esc(ic)}" title="${esc(ic)}">${iconHTML(ic)}</div>`).join('');

// ---------------------------------------------------------------- finding elements

const OWN = '#qd_launcher, #qd_panel, #qd_arc, #qd_pickbar, #qd_hl';
const isOwn = el => !!el?.closest?.(OWN);

function isShown(el) {
    if (!el?.isConnected || !el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
}

function queryAll(sel) {
    try { return [...document.querySelectorAll(sel)]; } catch { return []; }
}
const queryShown = sel => queryAll(sel).find(el => !isOwn(el) && isShown(el)) ?? null;

// Classes that come and go with UI state make poor selectors.
const STATES = 'open|opened|close|closed|active|selected|hover|focus|focused|hidden|displaynone|visible|show|shown|toggled|disabled|checked|expanded|collapsed|dragging|pinned';
const STATE_CLASS = new RegExp(`^(${STATES})|(${STATES})$|^qd_|^cab_dragging$`, 'i');
const unique = sel => queryAll(sel).length === 1;
const cssStr = v => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/**
 * A CSS selector that finds `el` again after a reload. With `structural:false`
 * only id/class/attribute selectors are tried (needed for tray items, which we
 * move around the DOM) and null is returned when none is unique.
 */
function buildSelector(el, { structural = true } = {}) {
    const tag = el.tagName.toLowerCase();
    if (el.id && unique(`#${CSS.escape(el.id)}`)) return `#${CSS.escape(el.id)}`;
    for (const a of ['data-i18n', 'title', 'aria-label', 'name', 'data-id', 'data-action', 'data-type']) {
        const v = el.getAttribute(a);
        if (v && v.length < 120) {
            const s = `${tag}[${a}="${cssStr(v)}"]`;
            if (unique(s)) return s;
        }
    }
    const cls = [...el.classList].filter(c => !STATE_CLASS.test(c)).map(c => `.${CSS.escape(c)}`).join('');
    if (cls && unique(tag + cls)) return tag + cls;
    if (!structural) return null;

    const parts = [];
    let cur = el;
    while (cur && cur !== document.body && cur.parentElement && parts.length < 10) {
        if (cur !== el && cur.id && unique(`#${CSS.escape(cur.id)}`)) {
            parts.unshift(`#${CSS.escape(cur.id)}`);
            return parts.join(' > ');
        }
        const t = cur.tagName.toLowerCase();
        const same = [...cur.parentElement.children].filter(c => c.tagName === cur.tagName);
        parts.unshift(same.length > 1 ? `${t}:nth-of-type(${same.indexOf(cur) + 1})` : t);
        cur = cur.parentElement;
    }
    return `body > ${parts.join(' > ')}`;
}

const CLICKABLE = 'button, a, input, select, label, [role="button"], [role="menuitem"], [onclick], .menu_button, .interactable, .list-group-item, .drawer-toggle, .drawer-icon, .mes_button, .right_menu_button';

/** The element a tap on `t` is really aimed at. */
function clickableOf(t) {
    const el = t.closest(CLICKABLE) ?? t;
    return isOwn(el) || el === document.body || el === document.documentElement ? null : el;
}

const CORE = '#top-bar, #top-settings-holder, #sheld, #chat, #form_sheld, #send_form, #leftNavPanel, #rightNavPanel, #movingDivs, #toast-container, #bg1, #bg_custom, .drawer-content, dialog, .popup';

/** The floating container around `t` (what an extension positioned on screen), or null. */
function floatingRootOf(t) {
    const { vw, vh } = viewportSize();
    let absolute = null;
    for (let el = t; el && el !== document.body; el = el.parentElement) {
        if (isOwn(el)) return null;
        const pos = getComputedStyle(el).position;
        if (pos === 'fixed' || pos === 'sticky') {
            const r = el.getBoundingClientRect();
            if (el.matches(CORE) || (r.width > vw * 0.6 && r.height > vh * 0.4)) return absolute;
            return el;
        }
        if (pos === 'absolute' && !absolute) {
            const r = el.getBoundingClientRect();
            if (!el.matches(CORE) && r.width <= Math.max(160, vw * 0.5) && r.height <= Math.max(160, vh * 0.3)) absolute = el;
        }
    }
    return absolute;
}

/** Small fixed-position elements that look like floating buttons. */
function scanFloating() {
    const { vw, vh } = viewportSize();
    const out = [];
    const visit = (parent, depth) => {
        for (const c of parent.children) {
            if (isOwn(c) || c.matches('script, style, link, template, #chat, #bg1, #bg_custom, #toast-container')) continue;
            if (c.dataset.qdTray) continue;
            const cs = getComputedStyle(c);
            if (cs.display === 'none') continue;
            if (cs.position === 'fixed' && isShown(c) && !c.matches(CORE)) {
                const r = c.getBoundingClientRect();
                if (r.width > 0 && r.height > 0 && r.width <= Math.max(160, vw * 0.5) && r.height <= Math.max(160, vh * 0.3)) {
                    out.push(c);
                    continue;
                }
            }
            if (depth < 3) visit(c, depth + 1);
        }
    };
    visit(document.body, 0);
    return out;
}

function labelOf(el) {
    const t = el.getAttribute('title') || el.getAttribute('aria-label') || el.dataset?.tooltip || el.innerText || el.value || '';
    const s = String(t).replace(/\s+/g, ' ').trim();
    return s ? s.slice(0, 28) : 'ปุ่ม';
}

const FA_STYLE = /^fa-(solid|regular|brands|light|thin|duotone)$/;
const FA_SKIP = /^fa-(fw|lg|xl|xs|sm|2xs|2xl|\dx|spin|spin-pulse|pulse|beat|beat-fade|fade|bounce|flip|shake|border|inverse|pull-left|pull-right|stack|stack-1x|stack-2x|width-auto)$/;

/** Font Awesome icon classes on or inside `el`, e.g. "fa-solid fa-sliders". */
function iconOf(el) {
    const from = e => {
        if (!e) return null;
        const fa = [...e.classList].filter(c => c.startsWith('fa-') && !FA_SKIP.test(c));
        const name = fa.find(c => !FA_STYLE.test(c));
        if (!name) return null;
        const style = fa.find(c => FA_STYLE.test(c)) ?? (e.classList.contains('far') ? 'fa-regular' : e.classList.contains('fab') ? 'fa-brands' : 'fa-solid');
        return `${style} ${name}`;
    };
    return from(el) ?? from(el.querySelector('[class*="fa-"]')) ?? 'fa-solid fa-circle-dot';
}

// ---------------------------------------------------------------- UI skeleton

let launcher = null;
let panel = null;         // the card: tray, editor, add menu, bar (+ grid in grid layout)
let arc = null;           // shortcut buttons fanned around the launcher
let editing = false;
let edit = null;          // { kind: 'sc' | 'tray' | 'launcher', id }
let arcSlots = [];        // [{ x, y }] centres of the arc buttons, in shortcut order
const slots = new Map();  // tray id -> slot element
const live = new Map();   // tray id -> { el, home: { parent, next }, obs }

const isOpen = () => !!panel?.classList.contains('qd_open');

function buildUI() {
    launcher = document.createElement('div');
    launcher.id = 'qd_launcher';
    launcher.setAttribute('role', 'button');
    launcher.tabIndex = 0;
    launcher.title = 'Quick Dock — แตะเพื่อเปิด · ลากเพื่อย้าย · กดค้างเพื่อเปลี่ยนไอคอน';
    launcher.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); togglePanel(); } });
    makeDraggable(launcher, {
        onTap: () => (pick ? endPick() : togglePanel()), // during pick mode: cancel
        onLong: () => { if (pick) return; openPanel(); setEditing(true); openEditor('launcher', null); },
    });

    arc = document.createElement('div');
    arc.id = 'qd_arc';
    arc.addEventListener('click', e => {
        const item = e.target.closest('.qd_arc_item');
        if (item) onShortcutTap(item.dataset.id);
    });

    panel = document.createElement('div');
    panel.id = 'qd_panel';
    panel.innerHTML = `
        <div class="qd_tray"></div>
        <div class="qd_grid"></div>
        <div class="qd_hint"></div>
        <div class="qd_addmenu">
            <div class="qd_addbtn" data-add="pick" role="button" tabindex="0"><i class="fa-solid fa-crosshairs"></i> เลือกปุ่มบนจอ (กดค้าง)</div>
            ${Object.entries(BUILTINS).map(([k, b]) => `<div class="qd_addbtn" data-add="${k}" role="button" tabindex="0">${iconHTML(b.icon)} ${esc(b.hint)}</div>`).join('')}
        </div>
        <div class="qd_editor">
            <div class="qd_ed_title"></div>
            <input type="text" class="text_pole qd_ed_label" placeholder="ชื่อ" enterkeyhint="done">
            <div class="qd_ed_iconrow">
                <span class="qd_ed_iconprev"></span>
                <input type="text" class="text_pole qd_ed_icon" placeholder="อีโมจิ · fa-solid fa-star · ลิงก์รูป" enterkeyhint="done">
                <div class="menu_button qd_ed_img" title="ใช้รูปภาพจากเครื่อง (PNG พื้นใส หรือ GIF ได้)"><i class="fa-solid fa-image"></i></div>
                <input type="file" class="qd_ed_file" accept="image/*" hidden>
            </div>
            <div class="qd_icongrid">${iconGridHTML()}</div>
            <div class="qd_ed_btns">
                <div class="menu_button qd_ed_left" title="เลื่อนไปก่อน"><i class="fa-solid fa-arrow-left"></i></div>
                <div class="menu_button qd_ed_right" title="เลื่อนไปหลัง"><i class="fa-solid fa-arrow-right"></i></div>
                <div class="menu_button qd_ed_rebind" title="ผูกกับปุ่มอื่น"><i class="fa-solid fa-crosshairs"></i></div>
                <div class="menu_button qd_ed_proxy"></div>
                <div class="menu_button qd_ed_del"></div>
                <div class="menu_button qd_ed_done" title="เสร็จ"><i class="fa-solid fa-check"></i></div>
            </div>
        </div>
        <div class="qd_bar">
            <div class="qd_barbtn" data-act="add-sc" role="button" tabindex="0" title="เพิ่มช็อตคัท"><i class="fa-solid fa-plus"></i><span>ช็อตคัท</span></div>
            <div class="qd_barbtn" data-act="add-tray" role="button" tabindex="0" title="เก็บปุ่มลอยของ extension อื่นเข้า dock"><i class="fa-solid fa-inbox"></i><span>ปุ่มลอย</span></div>
            <div class="qd_barbtn qd_launcherbtn" data-act="launcher-icon" role="button" tabindex="0" title="เปลี่ยนไอคอนปุ่มหลัก"><span class="qd_launcherprev"></span><span>ปุ่มหลัก</span></div>
            <div class="qd_barbtn qd_editbtn" data-act="edit" role="button" tabindex="0" title="แก้ไข / จัดลำดับ / ลบ"><i class="fa-solid fa-pen"></i></div>
        </div>`;

    panel.querySelector('.qd_grid').addEventListener('click', e => {
        const item = e.target.closest('.qd_sc');
        if (item) onShortcutTap(item.dataset.id);
    });
    // Capture phase: a docked button's own click handler often calls stopPropagation (Chat Auto Backup,
    // Chat Browser…), so a bubbling listener never hears the tap and the card stays open.
    const tray = panel.querySelector('.qd_tray');
    let trayDown = null;      // { x, y, at } of the pointerdown on a tray slot
    let trayCloseTimer = null; // fallback close when the button cancels the click (preventDefault on touchend)
    const closeAfterTray = () => {
        clearTimeout(trayCloseTimer);
        trayCloseTimer = null;
        if (settings().closeOnTray) setTimeout(closePanel, 0); // after the button's own handler
    };
    tray.addEventListener('pointerdown', e => {
        trayDown = e.target.closest('.qd_slot') ? { x: e.clientX, y: e.clientY } : null;
    }, true);
    tray.addEventListener('pointerup', e => {
        const down = trayDown;
        trayDown = null;
        if (!down || editing || !isOpen() || e.target.closest?.('.qd_proxy')) return;
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return; // a drag, not a tap
        clearTimeout(trayCloseTimer);
        trayCloseTimer = setTimeout(() => { diag('tray tap without click → close'); closeAfterTray(); }, 450);
    }, true);
    tray.addEventListener('click', e => {
        const slot = e.target.closest('.qd_slot');
        if (!slot) return;
        if (editing) { e.preventDefault(); e.stopPropagation(); openEditor('tray', slot.dataset.id); return; }
        // Next tick: the real tap must finish bubbling first, or the button's "tapped outside" handling would close what it just opened.
        if (e.target.closest('.qd_proxy')) { const el = live.get(slot.dataset.id)?.el; setTimeout(() => forwardTap(el), 0); }
        closeAfterTray();
    }, true);
    panel.querySelector('.qd_bar').addEventListener('click', e => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'add-sc') toggleAddMenu();
        if (act === 'add-tray') startPick('tray');
        if (act === 'edit') setEditing(!editing);
        if (act === 'launcher-icon') openEditor('launcher', null);
    });
    panel.querySelector('.qd_addmenu').addEventListener('click', e => {
        const add = e.target.closest('[data-add]')?.dataset.add;
        if (!add) return;
        panel.querySelector('.qd_addmenu').classList.remove('qd_show');
        if (add === 'pick') { startPick('sc'); return; }
        const s = settings();
        if (!s.shortcuts.some(x => x.builtin === add)) {
            s.shortcuts.unshift({ id: newId('b'), builtin: add, label: BUILTINS[add].label, icon: BUILTINS[add].icon });
            save();
            renderSettingsLists();
        }
        renderPanel();
    });
    wireEditor();

    // Keep the card above the on-screen keyboard while a field is being edited.
    panel.addEventListener('focusin', () => setTimeout(placePanel, 60));
    panel.addEventListener('focusout', () => setTimeout(placePanel, 120));

    document.body.append(launcher, arc, panel);

    // Close when tapping elsewhere.
    document.addEventListener('pointerdown', e => {
        if (!isOpen() || forwarding) return;
        if (panel.contains(e.target) || launcher.contains(e.target) || arc.contains(e.target)) return;
        if (e.target.closest?.('#qd_settings')) return; // live preview while adjusting the look
        closePanel();
    }, true);
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (pick) endPick();
        else if (isOpen()) closePanel();
    });

    const reflow = () => {
        placeLauncher();
        if (!isOpen()) return;
        if (isTyping()) placePanel(); else renderPanel();
    };
    window.addEventListener('resize', reflow);
    window.visualViewport?.addEventListener('resize', reflow);
    window.visualViewport?.addEventListener('scroll', () => { if (isOpen() && isTyping()) placePanel(); });
}

function colorValue(key, which) {
    const s = settings();
    if (key === 'custom') return s.customColors[which] || DEFAULTS.customColors[which];
    const v = COLOR_SOURCES[key]?.[1];
    return v ? `var(${v})` : null;
}

let palette = null; // theme-palette.js handle

/**
 * Colours for one group (buttons or the card). Slots set to a theme colour or a custom colour are used as they are;
 * 'auto' slots come from the theme palette, adjusted to stay readable on that group's real background.
 * Returns { slot: css colour } for every slot (null = keep the CSS fallback).
 */
function groupColors(slots) {
    const s = settings();
    const base = floatColors(palette?.current, {});
    const fixed = {};
    for (const [role, [key, which]] of Object.entries(slots)) {
        const mode = s[key];
        fixed[role] = mode === 'auto' ? null : mode === 'auto_accent' ? base?.accent ?? null : colorValue(mode, which);
    }
    const c = floatColors(palette?.current, fixed) ?? {};
    const out = {};
    for (const [role, [key]] of Object.entries(slots)) {
        out[role] = s[key] === 'auto' ? c[role] ?? null : fixed[role];
    }
    return out;
}

// Theme colours like --SmartThemeBlurTintColor carry their own alpha, which would multiply with
// the opacity slider. Keep only the RGB so the slider alone decides how see-through buttons are.
const RELATIVE_COLOR = globalThis.CSS?.supports?.('color', 'rgb(from red r g b / 1)') ?? false;
let colorProbe = null;
function opaque(color) {
    if (RELATIVE_COLOR) return `rgb(from ${color} r g b / 1)`;
    // Older browsers (iOS < 16.4): resolve to a fixed colour now; it refreshes whenever applyLook runs.
    colorProbe ??= Object.assign(document.createElement('span'), { hidden: true });
    if (!colorProbe.isConnected) document.body.append(colorProbe);
    colorProbe.style.color = '';
    colorProbe.style.color = color;
    const m = getComputedStyle(colorProbe).color.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
    return m ? `rgb(${m[1]}, ${m[2]}, ${m[3]})` : color;
}

const itemSize = () => clamp(Number(settings().itemSize) || DEFAULTS.itemSize, 30, 80);
const labelsVisible = () => { const m = settings().labelMode; return m === 'show' || (m === 'edit' && editing); };

function applyLook() {
    const s = settings();
    const root = document.documentElement;
    const set = (k, v) => root.style.setProperty(k, v);
    const btn = groupColors({ fg: ['iconColor', 'icon'], bg: ['bgColor', 'bg'], border: ['borderColor', 'border'], accent: ['accentColor', 'accent'] });
    const card = groupColors({ fg: ['cardTextColor', 'cardText'], bg: ['cardBgColor', 'cardBg'], border: ['cardBorderColor', 'cardBorder'] });
    set('--qd-fg', btn.fg ?? 'var(--SmartThemeBodyColor)');
    set('--qd-bg', opaque(btn.bg ?? 'var(--SmartThemeBlurTintColor)'));
    set('--qd-border', btn.border ?? 'var(--SmartThemeBorderColor)');
    set('--qd-accent', btn.accent ?? 'var(--SmartThemeQuoteColor)');
    set('--qd-bg-op', `${clamp(Number.isFinite(Number(s.bgOpacity)) ? Number(s.bgOpacity) : 85, 0, 100)}%`);
    set('--qd-card-fg', card.fg ?? 'var(--SmartThemeBodyColor)');
    set('--qd-card-bg', opaque(card.bg ?? 'var(--SmartThemeBlurTintColor)'));
    set('--qd-card-border', card.border ?? 'var(--SmartThemeBorderColor)');
    set('--qd-card-bg-op', `${clamp(Number.isFinite(Number(s.cardBgOpacity)) ? Number(s.cardBgOpacity) : 92, 0, 100)}%`);
    set('--qd-blur-radius', `${s.blurPx}px`);
    set('--qd-card-blur-radius', `${s.cardBlurPx}px`);
    set('--qd-idle-op', String(clamp(Number(s.idleOpacity) || 100, 15, 100) / 100));
    set('--qd-item', `${itemSize()}px`);
    set('--qd-icon', String(clamp(Number(s.iconScale) || DEFAULTS.iconScale, 25, 75) / 100));
    for (const k of Object.keys(FX)) root.classList.toggle(`qd-fx-${k}`, s.fx === k);
    set('--qd-radius', (SHAPES[s.shape] ?? SHAPES.circle)[1]);
    set('--qd-bw', `${clamp(Number.isFinite(Number(s.borderWidth)) ? Math.round(Number(s.borderWidth)) : 1, 0, 4)}px`);
    set('--qd-bstyle', BORDER_STYLES[s.borderStyle] ? s.borderStyle : 'solid');
    const grad = s.gradColor === 'auto' || s.gradColor === 'auto_accent' ? btn.accent : colorValue(s.gradColor, 'grad');
    set('--qd-grad', opaque(grad ?? 'var(--SmartThemeQuoteColor)'));
    for (const k of Object.keys(FACES)) root.classList.toggle(`qd-face-${k}`, s.faceStyle === k);
    for (const k of Object.keys(GLOWS)) root.classList.toggle(`qd-glow-${k}`, s.glow === k);
    for (const k of Object.keys(ICON_FX)) root.classList.toggle(`qd-icon-${k}`, s.iconFx === k);
    const fit = IMAGE_FITS[s.imageFit] ? s.imageFit : 'fill';
    root.classList.toggle('qd-imgfill', fit !== 'icon');
    root.classList.toggle('qd-imgbare', fit === 'bare');
    set('--qd-img-k', String(clamp(Number(s.imageScale) || 100, 50, 200) / 100));
    root.classList.toggle('qd-blur', !!s.blur);
    root.classList.toggle('qd-noshadow', !s.shadow);
    root.classList.toggle('qd-card-blur', !!s.cardBlur);
    root.classList.toggle('qd-card-noshadow', !s.cardShadow);

    launcher.style.setProperty('--qd-size', `${clamp(Number(s.size) || DEFAULTS.size, 28, 90)}px`);
    launcher.innerHTML = iconHTML(s.icon || DEFAULTS.icon);
    panel.querySelector('.qd_launcherprev').innerHTML = iconHTML(s.icon || DEFAULTS.icon);
    panel.style.setProperty('--qd-cols', clamp(Number(s.columns) || DEFAULTS.columns, 2, 8));
    const trayCols = Math.round(Number(s.trayColumns)) || 0;
    panel.classList.toggle('qd_traycols', trayCols > 0);
    panel.style.setProperty('--qd-tray-cols', clamp(trayCols, 1, 8));
    launcher.classList.toggle('qd_off', !s.enabled);
    arc.classList.toggle('qd_nolabels', !labelsVisible());
    placeLauncher();
    updateBadge();
}

// ---------------------------------------------------------------- launcher position & drag

function normPos(p) {
    const x = clamp(Number(p?.x), 0, 1), y = clamp(Number(p?.y), 0, 1);
    const edge = ['left', 'right', 'top', 'bottom'].includes(p?.edge) ? p.edge : null;
    return { x: Number.isFinite(x) ? x : 1, y: Number.isFinite(y) ? y : 0.8, edge };
}

function placeLauncher() {
    if (!launcher || launcher.classList.contains('qd_dragging')) return;
    const { vw, vh } = viewportSize();
    const w = launcher.offsetWidth, h = launcher.offsetHeight;
    const travelX = Math.max(0, vw - w - 2 * EDGE_MARGIN);
    const travelY = Math.max(0, vh - h - 2 * EDGE_MARGIN);
    const p = normPos(settings().pos);
    let left = EDGE_MARGIN + p.x * travelX;
    let top = EDGE_MARGIN + p.y * travelY;
    if (p.edge === 'left') left = EDGE_MARGIN;
    if (p.edge === 'right') left = EDGE_MARGIN + travelX;
    if (p.edge === 'top') top = EDGE_MARGIN;
    if (p.edge === 'bottom') top = EDGE_MARGIN + travelY;
    launcher.style.left = `${Math.round(left)}px`;
    launcher.style.top = `${Math.round(top)}px`;
}

function snapLauncher() {
    const { vw, vh } = viewportSize();
    const r = launcher.getBoundingClientRect();
    const dist = { left: r.left, right: vw - r.right, top: r.top, bottom: vh - r.bottom };
    const edge = Object.keys(dist).reduce((a, b) => (dist[b] < dist[a] ? b : a));
    const pos = {
        x: clamp((r.left - EDGE_MARGIN) / Math.max(1, vw - r.width - 2 * EDGE_MARGIN), 0, 1),
        y: clamp((r.top - EDGE_MARGIN) / Math.max(1, vh - r.height - 2 * EDGE_MARGIN), 0, 1),
        edge,
    };
    if (edge === 'left') pos.x = 0;
    if (edge === 'right') pos.x = 1;
    if (edge === 'top') pos.y = 0;
    if (edge === 'bottom') pos.y = 1;
    settings().pos = pos;
    save();
}

/* The launcher acts on pointerup (pick mode eats clicks, so it can't wait for click). The browser still
 * fires a click for that same tap a moment later, at the same spot. If the card or arc opened under the
 * finger, that click would press whatever shortcut is there, so swallow it. */
let ghostUntil = 0;
const armGhostGuard = () => { ghostUntil = performance.now() + 500; };
document.addEventListener('click', e => {
    if (performance.now() > ghostUntil) return;
    if (!(panel?.contains(e.target) || arc?.contains(e.target))) return;
    ghostUntil = 0;
    e.preventDefault();
    e.stopImmediatePropagation();
    diag(`swallowed the click that followed the opening tap (${elName(e.target)})`);
}, true);

function makeDraggable(el, { onTap, onLong }) {
    let start = null;
    let dragged = false;
    let longTimer = null;
    let longFired = false;
    el.addEventListener('pointerdown', e => {
        if (e.button > 0) return;
        const r = el.getBoundingClientRect();
        start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, id: e.pointerId };
        dragged = false;
        longFired = false;
        clearTimeout(longTimer);
        longTimer = setTimeout(() => { if (start && !dragged) { longFired = true; navigator.vibrate?.(15); onLong?.(); } }, 600);
        try { el.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
    });
    el.addEventListener('pointermove', e => {
        if (!start || e.pointerId !== start.id || longFired) return;
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (!dragged && Math.hypot(dx, dy) < 6) return;
        if (!dragged) { clearTimeout(longTimer); closePanel(); }
        dragged = true;
        el.classList.add('qd_dragging');
        const { vw, vh } = viewportSize();
        el.style.left = `${clamp(start.left + dx, 0, Math.max(0, vw - el.offsetWidth))}px`;
        el.style.top = `${clamp(start.top + dy, 0, Math.max(0, vh - el.offsetHeight))}px`;
    });
    const end = e => {
        if (!start || e.pointerId !== start.id) return;
        clearTimeout(longTimer);
        try { el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        start = null;
        if (longFired) { armGhostGuard(); return; }
        if (!dragged) { if (e.type === 'pointerup') { armGhostGuard(); onTap(); } return; }
        el.classList.remove('qd_dragging');
        if (e.type === 'pointerup') snapLauncher();
        placeLauncher();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('contextmenu', e => e.preventDefault());
}

// ---------------------------------------------------------------- diagnostics (phones have no console)

let openedAt = 0;
const diagLog = [];
function diag(msg) {
    diagLog.push(`${new Date().toISOString().slice(11, 23)} ${msg}`);
    if (diagLog.length > 30) diagLog.shift();
}

/** Show an error on screen as well as in the console. */
function reportError(where, err) {
    console.error(LOG, where, err);
    diag(`ERROR ${where}: ${err?.stack || err}`);
    try { globalThis.toastr?.error(`${where}: ${err?.message ?? err}`, 'Quick Dock', { timeOut: 15000, extendedTimeOut: 15000 }); } catch { /* ignore */ }
}

window.addEventListener('error', e => {
    if (String(e.filename || '').startsWith(BASE_URL.href)) diag(`window error ${e.message} @${String(e.filename).slice(BASE_URL.href.length)}:${e.lineno}`);
});
window.addEventListener('unhandledrejection', e => {
    if (String(e.reason?.stack || '').includes(BASE_URL.href)) diag(`unhandled ${e.reason?.message ?? e.reason}`);
});

const rectText = el => { const r = el.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`; };

/** Open the dock, measure what is really on screen, close it again, and return a report. */
async function runDiagnostics() {
    const lines = [];
    const add = (k, v) => lines.push(`${k}: ${v}`);
    let remote = '?';
    try { remote = String((await (await fetch(new URL('manifest.json', BASE_URL), { cache: 'no-store' })).json())?.version ?? '?'); } catch { /* offline */ }
    add('version', `v${VERSION} (server ${remote})`);
    add('ua', navigator.userAgent);
    const vv = window.visualViewport;
    add('viewport', `${innerWidth}x${innerHeight} · vv ${vv ? `${Math.round(vv.width)}x${Math.round(vv.height)} @${Math.round(vv.offsetLeft)},${Math.round(vv.offsetTop)} scale ${vv.scale}` : '-'} · dpr ${devicePixelRatio}`);
    const s = settings();
    add('settings', `enabled=${s.enabled} layout=${s.layout} shortcuts=${s.shortcuts?.length} tray=${s.tray?.length ?? '-'} pos=${JSON.stringify(s.pos)}`);
    add('html class', document.documentElement.className);

    const before = diagLog.length;
    const wasOpen = isOpen();
    if (!wasOpen) openPanel();
    await new Promise(r => setTimeout(r, 700));
    for (const [name, el] of [['launcher', launcher], ['card', panel], ['arc', arc]]) {
        if (!el) { add(name, 'ไม่มี'); continue; }
        const cs = getComputedStyle(el);
        add(name, `inDOM=${document.body.contains(el)} ${rectText(el)} display:${cs.display} visibility:${cs.visibility} opacity:${cs.opacity} position:${cs.position} z:${cs.zIndex} class="${el.className}"`);
    }
    const items = arc ? [...arc.querySelectorAll('.qd_arc_item')] : [];
    if (items.length) add('arc items', items.map(rectText).join(' · '));
    const probe = el => {
        if (!el) return '-';
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el.contains(hit) ? 'เห็น' : `ถูกบังโดย ${elName(hit)}`;
    };
    add('กลางปุ่ม/การ์ด', `launcher ${probe(launcher)} · card ${probe(panel)}${items[0] ? ` · arc[0] ${probe(items[0])}` : ''}`);
    const br = fixedBreakers(panel, getComputedStyle);
    add('ตัวบัง fixed', br.length ? br.join(' | ') : 'ไม่มี');
    add('log', '');
    lines.push(...diagLog.slice(Math.max(0, before - 8)).map(x => '  ' + x));
    if (!wasOpen) closePanel();
    return lines.join('\n');
}

// ---------------------------------------------------------------- open / close / render

function togglePanel() {
    if (isOpen()) closePanel(); else openPanel();
}

function openPanel() {
    diag('open');
    if (!settings().enabled) { diag('open skipped: Quick Dock is disabled'); return; }
    openedAt = Date.now();
    // Visible first, then filled: a drawing error still leaves the card up and says why.
    panel.classList.add('qd_open');
    arc.classList.add('qd_open');
    launcher.classList.add('qd_active');
    try {
        applyLook();
        renderPanel();
    } catch (err) {
        reportError('วาด Quick Dock ไม่ได้', err);
    }
}

function closePanel() {
    if (!panel) return;
    if (isOpen()) diag(`close ${Date.now() - openedAt}ms หลังเปิด · ${(new Error().stack || '').split('\n').slice(1, 4).map(x => x.trim()).join(' < ')}`);
    if (panel.contains(document.activeElement)) document.activeElement.blur();
    panel.classList.remove('qd_open');
    arc.classList.remove('qd_open');
    launcher?.classList.remove('qd_active');
    panel.querySelector('.qd_addmenu').classList.remove('qd_show');
    setEditing(false);
}

function toggleAddMenu() {
    const menu = panel.querySelector('.qd_addmenu');
    const s = settings();
    menu.querySelectorAll('[data-add]').forEach(b => {
        b.hidden = b.dataset.add !== 'pick' && s.shortcuts.some(x => x.builtin === b.dataset.add);
    });
    menu.classList.toggle('qd_show');
    placePanel();
}

function shortcutHTML(sc, cls) {
    const sel = editing && edit?.id === sc.id ? ' qd_sel' : '';
    return `<div class="${cls}${sel}" role="button" tabindex="0" data-id="${esc(sc.id)}" title="${esc(sc.label)}">
        <div class="qd_btnface">${iconHTML(sc.icon || 'fa-solid fa-circle-dot')}</div><span>${esc(sc.label)}</span></div>`;
}

function renderPanel() {
    if (!panel) return;
    const s = settings();
    const useArc = s.layout === 'arc';
    arcSlots = useArc ? computeArcSlots(s.shortcuts.length) : [];
    const inArc = s.shortcuts.slice(0, arcSlots.length);
    const inGrid = s.shortcuts.slice(arcSlots.length); // arc layout: whatever did not fit
    arc.innerHTML = inArc.map(sc => shortcutHTML(sc, 'qd_arc_item')).join('');
    panel.querySelector('.qd_grid').innerHTML = inGrid.map(sc => shortcutHTML(sc, 'qd_sc')).join('');
    renderTray();
    const hint = panel.querySelector('.qd_hint');
    hint.textContent = editing
        ? 'แตะรายการเพื่อแก้ชื่อ ไอคอน ลำดับ หรือลบ'
        : (!s.shortcuts.length && !s.tray.length ? 'ยังว่างอยู่ — กด “ช็อตคัท” หรือ “ปุ่มลอย” ด้านล่าง' : '');
    panel.classList.toggle('qd_editing', editing);
    arc.classList.toggle('qd_editing', editing);
    arc.classList.toggle('qd_nolabels', !labelsVisible());
    placePanel();
    requestAnimationFrame(checkBlankTray);
}

function setEditing(on) {
    editing = !!on;
    if (!editing) edit = null;
    if (!panel) return;
    panel.classList.toggle('qd_editing', editing);
    arc.classList.toggle('qd_editing', editing);
    if (!editing) panel.querySelector('.qd_editor').classList.remove('qd_show');
    if (isOpen()) renderPanel();
}

function onShortcutTap(id) {
    const sc = settings().shortcuts.find(x => x.id === id);
    if (!sc) return;
    if (editing) openEditor('sc', sc.id); else runShortcut(sc);
}

// ---------------------------------------------------------------- placement

const isTyping = () => !!panel && panel.contains(document.activeElement) && document.activeElement.matches('input:not([type="color"]), textarea');

/**
 * Button centres on rings around the launcher, filling the side that faces
 * the middle of the screen — where the thumb reaches when the launcher sits
 * at the edge the hand holds. Each ring's buttons are centred on that side.
 */
function computeArcSlots(n) {
    if (!n || !launcher) return [];
    const { vw, vh } = viewportSize();
    const l = launcher.getBoundingClientRect();
    const cx = l.left + l.width / 2, cy = l.top + l.height / 2;
    const onRight = cx > vw / 2;
    const item = itemSize();
    const label = labelsVisible() ? ARC_LABEL : 0;
    const half = item / 2;
    // Room for the label under each button, so neither neighbours nor the next ring land on it.
    // (Near a screen edge the label lines up with the button's inner side instead — see placeArc.)
    const span = label ? Math.max(item + label + 10, ARC_LABEL_W + 6) : item + 12;
    const gap = item + (label ? label + 12 : 14);
    const fits = (x, y) => x - half >= EDGE_MARGIN && x + half <= vw - EDGE_MARGIN
        && y - half >= EDGE_MARGIN && y + half + label <= vh - EDGE_MARGIN;
    const out = [];
    for (let ring = 0; out.length < n && ring < ARC_MAX_RINGS; ring++) {
        const R = l.width / 2 + half + 14 + ring * gap;
        if (ring > 0 && R > ARC_REACH) break;
        const step = span / R;
        // Sweep from pointing up, through pointing inward, to pointing down — reads top-to-bottom like the list.
        const candidates = [];
        for (let a = 0; a <= Math.PI + 1e-6; a += step) {
            const theta = onRight ? 1.5 * Math.PI - a : -Math.PI / 2 + a;
            const x = cx + R * Math.cos(theta), y = cy + R * Math.sin(theta);
            if (fits(x, y)) candidates.push({ x, y });
        }
        const m = Math.min(n - out.length, candidates.length);
        const from = Math.floor((candidates.length - m) / 2);
        out.push(...candidates.slice(from, from + m));
    }
    return out;
}

function placeArc() {
    const items = [...arc.children];
    let box = null;
    items.forEach((item, i) => {
        const p = arcSlots[i];
        if (!p) return;
        const size = itemSize(), label = labelsVisible() ? ARC_LABEL : 0;
        item.style.left = `${Math.round(p.x - size / 2)}px`;
        item.style.top = `${Math.round(p.y - size / 2)}px`;
        const halfW = Math.max(size / 2, label ? ARC_LABEL_W / 2 : 0);
        const { vw } = viewportSize();
        const nearRight = label && p.x + halfW > vw - 2, nearLeft = label && p.x - halfW < 2;
        item.classList.toggle('qd_lbl_end', nearRight);
        item.classList.toggle('qd_lbl_start', nearLeft && !nearRight);
        const extra = halfW - size / 2;
        const r = {
            l: p.x - size / 2 - (nearLeft ? 0 : extra), t: p.y - size / 2,
            r: p.x + size / 2 + (nearRight ? 0 : extra), b: p.y + size / 2 + label,
        };
        box = box ? { l: Math.min(box.l, r.l), t: Math.min(box.t, r.t), r: Math.max(box.r, r.r), b: Math.max(box.b, r.b) } : r;
    });
    return box;
}

function placePanel() {
    if (!isOpen()) return;
    const s = settings();
    const typing = isTyping();
    arc.classList.toggle('qd_hide', typing || s.layout !== 'arc');
    panel.classList.toggle('qd_gridmode', s.layout !== 'arc');
    if (typing) { placeCardAboveKeyboard(); return; }

    const { vw, vh } = viewportSize();
    panel.style.maxWidth = `${vw - 2 * EDGE_MARGIN}px`;
    panel.style.maxHeight = `${vh - 2 * EDGE_MARGIN}px`;
    const l = launcher.getBoundingClientRect();
    const w = panel.offsetWidth, h = panel.offsetHeight, gap = 8;
    const onRight = l.left + l.width / 2 > vw / 2;
    let left, top;

    const box = s.layout === 'arc' ? placeArc() : null;
    if (box) {
        // Card goes beyond the arc, on the launcher's side of the screen, away from the thumb.
        const around = { t: Math.min(box.t, l.top), b: Math.max(box.b, l.bottom) };
        left = onRight ? vw - EDGE_MARGIN - w : EDGE_MARGIN;
        if (around.t - gap - h >= EDGE_MARGIN) top = around.t - gap - h;
        else if (around.b + gap + h <= vh - EDGE_MARGIN) top = around.b + gap;
        else top = around.t - gap - h; // no room: overlap as little as the clamp allows
    } else {
        const roomLeft = l.left - gap - EDGE_MARGIN;
        const roomRight = vw - l.right - gap - EDGE_MARGIN;
        if (roomLeft >= w || roomRight >= w) {
            const goLeft = onRight ? roomLeft >= w : roomRight < w;
            left = goLeft ? l.left - gap - w : l.right + gap;
            top = l.top + l.height / 2 - h / 2;
        } else {
            const below = vh - l.bottom - gap - EDGE_MARGIN;
            const above = l.top - gap - EDGE_MARGIN;
            top = below >= h || below >= above ? l.bottom + gap : l.top - gap - h;
            left = l.left + l.width / 2 - w / 2;
        }
    }
    panel.style.left = `${Math.round(clamp(left, EDGE_MARGIN, Math.max(EDGE_MARGIN, vw - w - EDGE_MARGIN)))}px`;
    panel.style.top = `${Math.round(clamp(top, EDGE_MARGIN, Math.max(EDGE_MARGIN, vh - h - EDGE_MARGIN)))}px`;
}

/** While typing: pin the card to the top of the visible area and scroll the editor into view inside it. */
function placeCardAboveKeyboard() {
    const a = visibleArea();
    panel.style.maxWidth = `${a.w - 2 * EDGE_MARGIN}px`;
    panel.style.maxHeight = `${Math.max(120, a.h - 2 * EDGE_MARGIN)}px`;
    const w = panel.offsetWidth;
    const curLeft = parseFloat(panel.style.left) || 0;
    panel.style.left = `${Math.round(a.x + clamp(curLeft - a.x, EDGE_MARGIN, Math.max(EDGE_MARGIN, a.w - w - EDGE_MARGIN)))}px`;
    panel.style.top = `${Math.round(a.y + EDGE_MARGIN)}px`;
    const field = document.activeElement;
    const ed = panel.querySelector('.qd_editor');
    const target = ed.contains(field) ? field : ed;
    panel.scrollTop = Math.max(0, target.offsetTop - 40);
}

// ---------------------------------------------------------------- editor

function currentEditItem() {
    if (!edit) return null;
    if (edit.kind === 'launcher') return settings();
    const list = edit.kind === 'sc' ? settings().shortcuts : settings().tray;
    return list.find(x => x.id === edit.id) ?? null;
}

function openEditor(kind, id) {
    edit = { kind, id };
    const item = currentEditItem();
    if (!item) return;
    if (!editing) { editing = true; }
    const ed = panel.querySelector('.qd_editor');
    ed.classList.add('qd_show');
    ed.dataset.kind = kind;
    ed.classList.toggle('qd_builtin', !!item.builtin);
    ed.classList.toggle('qd_proxyed', kind === 'tray' && !!item.proxy);
    const px = ed.querySelector('.qd_ed_proxy');
    px.innerHTML = item.proxy ? '<i class="fa-solid fa-hand-pointer"></i> ใช้ปุ่มจริง' : '<i class="fa-solid fa-icons"></i> ใช้ไอคอนแทน';
    px.title = item.proxy
        ? 'ย้ายตัวปุ่มจริงเข้ามาใน dock'
        : 'ปุ่มว่างหรือกดไม่ได้ใน dock? — ปล่อยปุ่มจริงไว้ที่เดิม (ซ่อนไว้) แล้วแสดงไอคอนที่กดแทนปุ่มนั้นได้';
    ed.querySelector('.qd_ed_title').textContent = kind === 'launcher' ? 'ไอคอนปุ่มหลัก' : kind === 'tray' ? 'ปุ่มลอยใน dock' : item.builtin ? `ช็อตคัท: ${BUILTINS[item.builtin]?.hint ?? ''}` : 'ช็อตคัท';
    ed.querySelector('.qd_ed_label').value = kind === 'launcher' ? '' : item.label ?? '';
    showIconInput(ed.querySelector('.qd_ed_icon'), item.icon);
    ed.querySelector('.qd_ed_iconprev').innerHTML = iconHTML(item.icon);
    const del = ed.querySelector('.qd_ed_del');
    del.innerHTML = kind === 'sc' ? '<i class="fa-solid fa-trash"></i>' : '<i class="fa-solid fa-arrow-up-from-bracket"></i> คืนหน้าจอ';
    del.title = kind === 'sc' ? 'ลบช็อตคัทนี้' : 'เอาปุ่มนี้ออกจาก dock กลับไปลอยบนจอเหมือนเดิม';
    renderPanel();
}

function setIcon(value) {
    const item = currentEditItem();
    if (!item || (edit.kind === 'tray' && !item.proxy)) return;
    item.icon = cleanIcon(value) || (edit.kind === 'launcher' ? DEFAULTS.icon : 'fa-solid fa-circle-dot');
    save();
    const ed = panel.querySelector('.qd_editor');
    ed.querySelector('.qd_ed_iconprev').innerHTML = iconHTML(item.icon);
    if (edit.kind === 'launcher') {
        applyLook();
        syncSettingsIcon();
    } else {
        document.querySelectorAll(`#qd_arc [data-id="${CSS.escape(item.id)}"] .qd_btnface, #qd_panel .qd_sc[data-id="${CSS.escape(item.id)}"] .qd_btnface, #qd_panel .qd_slot[data-id="${CSS.escape(item.id)}"] .qd_proxy .qd_btnface`)
            .forEach(n => { n.innerHTML = iconHTML(item.icon); });
        renderSettingsLists();
    }
}

function wireEditor() {
    const ed = panel.querySelector('.qd_editor');
    ed.querySelector('.qd_ed_label').addEventListener('input', e => {
        const item = currentEditItem();
        if (!item || edit.kind === 'launcher') return;
        item.label = e.target.value.trim() || item.label;
        save();
        document.querySelectorAll(`#qd_arc [data-id="${CSS.escape(item.id)}"] span, #qd_panel .qd_sc[data-id="${CSS.escape(item.id)}"] span, #qd_panel .qd_slot[data-id="${CSS.escape(item.id)}"] .qd_slot_ph, #qd_panel .qd_slot[data-id="${CSS.escape(item.id)}"] .qd_proxy span`)
            .forEach(n => { n.textContent = item.label; });
    });
    ed.querySelectorAll('input').forEach(inp => inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); }));
    ed.querySelector('.qd_ed_icon').addEventListener('input', e => setIcon(e.target.value));
    wireImagePicker(ed.querySelector('.qd_ed_img'), ed.querySelector('.qd_ed_file'), url => {
        setIcon(url);
        showIconInput(ed.querySelector('.qd_ed_icon'), url);
    });
    ed.querySelector('.qd_icongrid').addEventListener('click', e => {
        const ic = e.target.closest('[data-icon]')?.dataset.icon;
        if (!ic) return;
        ed.querySelector('.qd_ed_icon').value = ic;
        setIcon(ic);
    });
    const move = d => {
        const list = edit?.kind === 'sc' ? settings().shortcuts : edit?.kind === 'tray' ? settings().tray : null;
        if (!list) return;
        const i = list.findIndex(x => x.id === edit.id);
        const j = i + d;
        if (i < 0 || j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        save();
        renderPanel();
        renderSettingsLists();
    };
    ed.querySelector('.qd_ed_left').addEventListener('click', () => move(-1));
    ed.querySelector('.qd_ed_right').addEventListener('click', () => move(1));
    ed.querySelector('.qd_ed_rebind').addEventListener('click', () => { if (edit?.kind === 'sc') startPick('sc', edit.id); });
    ed.querySelector('.qd_ed_proxy').addEventListener('click', () => {
        const item = currentEditItem();
        if (edit?.kind !== 'tray' || !item) return;
        setTrayProxy(item, !item.proxy);
        openEditor('tray', item.id);
    });
    ed.querySelector('.qd_ed_del').addEventListener('click', () => {
        if (!edit || edit.kind === 'launcher') return;
        if (edit.kind === 'sc') removeShortcut(edit.id); else removeTrayItem(edit.id);
        edit = null;
        ed.classList.remove('qd_show');
        renderPanel();
        renderSettingsLists();
    });
    ed.querySelector('.qd_ed_done').addEventListener('click', () => {
        if (panel.contains(document.activeElement)) document.activeElement.blur();
        edit = null;
        ed.classList.remove('qd_show');
        renderPanel();
    });
}

// ---------------------------------------------------------------- shortcuts

function removeShortcut(id) {
    const s = settings();
    s.shortcuts = s.shortcuts.filter(x => x.id !== id);
    save();
}

async function waitFor(fn, ms) {
    const end = performance.now() + ms;
    for (;;) {
        const v = fn();
        if (v || performance.now() > end) return v;
        await wait(50);
    }
}

/** Scroll the chat so the start of `mes` sits at the top. Re-checked briefly, as images/rendering can shift it. */
function scrollToMessage(mes) {
    const chat = document.getElementById('chat');
    if (!chat || !mes) return;
    const go = () => {
        const top = mes.getBoundingClientRect().top - chat.getBoundingClientRect().top + chat.scrollTop;
        chat.scrollTo({ top: Math.max(0, top - 4), behavior: 'auto' });
    };
    go();
    requestAnimationFrame(go);
    setTimeout(go, 250);
}

async function runBuiltin(kind) {
    const chat = document.getElementById('chat');
    const messages = () => (chat ? [...chat.querySelectorAll(':scope > .mes')] : []);
    let target = null;
    if (kind === 'top') {
        const first = messages()[0];
        if (first && Number(first.getAttribute('mesid')) > 0) {
            // Older messages aren't rendered yet; SillyTavern's /chat-jump loads them first.
            const c = ctx();
            if (typeof c.executeSlashCommandsWithOptions === 'function') {
                await c.executeSlashCommandsWithOptions('/chat-jump 0', { handleParserErrors: true, handleExecutionErrors: true });
                return;
            }
        }
        target = messages()[0];
    } else if (kind === 'last') {
        target = messages().at(-1);
    } else if (kind === 'lastBot') {
        target = messages().filter(m => m.getAttribute('is_user') === 'false' && m.getAttribute('is_system') !== 'true').at(-1);
    }
    if (!target) {
        toast.info(kind === 'lastBot' ? 'ยังไม่มีข้อความที่บอทตอบ' : 'ยังไม่มีข้อความในแชทนี้');
        return;
    }
    scrollToMessage(target);
}

async function runShortcut(sc) {
    if (settings().closeOnShortcut) closePanel();
    if (sc.builtin) { await runBuiltin(sc.builtin); return; }
    let el = queryShown(sc.sel);
    // Target inside a closed menu? Replay the taps that opened it, stopping as soon as it shows.
    for (const step of (el ? [] : sc.path ?? [])) {
        const opener = queryShown(step);
        if (!opener) continue;
        opener.click();
        el = await waitFor(() => queryShown(sc.sel), 500);
        if (el) break;
    }
    el ??= queryAll(sc.sel).find(x => !isOwn(x));
    if (!el) {
        toast.warn(`ไม่พบปุ่ม “${esc(sc.label)}” — เปิดหน้าที่มีปุ่มนั้นก่อน หรือผูกใหม่ในโหมดแก้ไข`);
        return;
    }
    if (el.matches('input[type="text"], textarea')) el.focus(); else el.click();
}

// ---------------------------------------------------------------- tray (adopted floating buttons)

function slotFor(item) {
    let slot = slots.get(item.id);
    if (!slot) {
        slot = document.createElement('div');
        slot.className = 'qd_slot';
        slot.dataset.id = item.id;
        slot.innerHTML = '<span class="qd_slot_ph"></span><div class="qd_sc qd_proxy" role="button" tabindex="0"><div class="qd_btnface"></div><span></span></div><div class="qd_slot_cover"></div>';
        slots.set(item.id, slot);
    }
    slot.querySelector('.qd_slot_ph').textContent = item.label;
    slot.classList.toggle('qd_proxymode', !!item.proxy);
    if (item.proxy) {
        const face = slot.querySelector('.qd_proxy');
        face.title = item.label;
        face.querySelector('.qd_btnface').innerHTML = iconHTML(item.icon || 'fa-solid fa-circle-dot');
        face.querySelector('span').textContent = item.label;
    }
    return slot;
}

function renderTray() {
    const tray = panel.querySelector('.qd_tray');
    const s = settings();
    for (const [id, slot] of slots) {
        if (!s.tray.some(x => x.id === id)) { release(id); slot.remove(); slots.delete(id); }
    }
    for (const item of s.tray) {
        const slot = slotFor(item);
        slot.classList.toggle('qd_sel', editing && edit?.id === item.id);
        tray.appendChild(slot); // appending in order also re-orders
    }
    syncTray();
}

function adopt(item, el) {
    let rec = live.get(item.id);
    if (!rec || rec.el !== el) {
        rec?.obs?.disconnect();
        rec = { el, home: { parent: el.parentElement, next: el.nextSibling }, obs: null };
        rec.obs = new MutationObserver(() => { updateBadge(); updateTrayVisibility(); });
        rec.obs.observe(el, { attributes: true, attributeFilter: ['data-state', 'class', 'hidden', 'style'] });
        live.set(item.id, rec);
    }
    el.dataset.qdTray = item.id;
    const slot = slotFor(item);
    if (item.proxy) {
        el.dataset.qdProxy = '1';
        if (slot.contains(el)) putBack(rec);
    } else {
        delete el.dataset.qdProxy;
        slot.insertBefore(el, slot.querySelector('.qd_slot_cover'));
    }
}

/** Return a docked button to where its extension put it. */
function putBack({ el, home }) {
    const parent = home.parent?.isConnected && !isOwn(home.parent) ? home.parent : document.body;
    const next = home.next?.parentNode === parent ? home.next : null;
    parent.insertBefore(el, next);
}

function release(id) {
    const rec = live.get(id);
    if (!rec) return;
    rec.obs?.disconnect();
    live.delete(id);
    const { el } = rec;
    delete el.dataset.qdTray;
    delete el.dataset.qdProxy;
    if (el.isConnected && slots.get(id)?.contains(el)) putBack(rec);
    setTimeout(() => window.dispatchEvent(new Event('resize')), 0); // let its extension re-position it
}

function releaseAll() {
    for (const id of [...live.keys()]) release(id);
    updateBadge();
}

function removeTrayItem(id) {
    const s = settings();
    s.tray = s.tray.filter(x => x.id !== id); // first, so nothing re-adopts it while it is being released
    save();
    release(id);
    slots.get(id)?.remove();
    slots.delete(id);
    updateBadge();
}

/** Switch a tray item between "the real button sits in the card" and "a stand-in icon taps the hidden button". */
function setTrayProxy(item, on) {
    const el = live.get(item.id)?.el;
    item.proxy = !!on;
    if (on && !item.icon) item.icon = el ? iconOf(el) : 'fa-solid fa-circle-dot';
    save();
    release(item.id);
    syncTray();
    renderSettingsLists();
    if (isOpen()) renderPanel();
}

/**
 * Some floating buttons only draw themselves where their own script positions
 * them (an absolutely placed child, a transform, a canvas sized to the screen…).
 * Moved into the card they leave an empty box that does nothing. Once, per
 * button, check whether anything of it is visible inside its slot; if not,
 * switch it to a stand-in icon.
 */
function checkBlankTray() {
    if (!isOpen() || editing) return;
    const panelBox = panel.getBoundingClientRect();
    for (const item of settings().tray) {
        if (item.proxy !== undefined) continue;
        const el = live.get(item.id)?.el;
        const slot = slots.get(item.id);
        if (!el || !slot?.contains(el) || slot.classList.contains('qd_gone')) continue;
        const r = slot.getBoundingClientRect();
        const box = { left: Math.max(r.left, panelBox.left), right: Math.min(r.right, panelBox.right), top: Math.max(r.top, panelBox.top), bottom: Math.min(r.bottom, panelBox.bottom) };
        if (box.right <= box.left || box.bottom <= box.top) continue; // scrolled out of view — try again next time
        if (paintsIn(el, box)) { item.proxy = false; save(); continue; }
        setTrayProxy(item, true);
        toast.info(`“${esc(item.label)}” แสดงใน dock ไม่ได้ เลยใช้ไอคอนแทนปุ่มนั้น (เปลี่ยนได้ที่ปุ่มดินสอ “แก้ไข” แล้วแตะปุ่มนั้น)`);
    }
}

/** Does any visible part of `el` (text, an icon, an image, a filled or bordered box) land inside `box`? */
function paintsIn(el, box) {
    const nodes = [el, ...el.querySelectorAll('*')].slice(0, 400);
    const faded = n => {
        for (let p = n; p && p !== el.parentElement; p = p.parentElement) if (Number(getComputedStyle(p).opacity) < 0.05) return true;
        return false;
    };
    const pseudo = (n, which) => {
        const c = getComputedStyle(n, which).content;
        return c && c !== 'none' && c !== 'normal';
    };
    for (const n of nodes) {
        if (!n.getClientRects().length) continue;
        const cs = getComputedStyle(n);
        if (cs.visibility !== 'visible' || cs.display === 'none') continue;
        const r = n.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || r.right <= box.left || r.left >= box.right || r.bottom <= box.top || r.top >= box.bottom) continue;
        const paints = /^(img|svg|canvas|video|picture|input|button)$/i.test(n.tagName)
            || cs.backgroundImage !== 'none'
            || !/^(transparent|rgba\(.*,\s*0\))$/.test(cs.backgroundColor)
            || (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && !/,\s*0\)$/.test(cs.borderTopColor))
            || [...n.childNodes].some(t => t.nodeType === Node.TEXT_NODE && t.textContent.trim())
            || pseudo(n, '::before') || pseudo(n, '::after');
        if (paints && !faded(n)) return true;
    }
    return false;
}

let forwarding = false;

/** Tap a hidden (stand-in) tray button the way a finger would: pointer, touch, then mouse events and click. */
function forwardTap(el) {
    if (!el?.isConnected) { toast.warn('ยังไม่พบปุ่มนี้บนหน้า'); return; }
    const all = [el, ...el.querySelectorAll('*')].filter(n => n.getClientRects().length);
    const target = all.find(n => n.matches(CLICKABLE) || getComputedStyle(n).cursor === 'pointer') ?? all.at(-1) ?? el;
    const r = target.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    const pointer = (type, buttons) => target.dispatchEvent(new PointerEvent(type, { ...at, buttons, pointerId: 1, pointerType: 'touch', isPrimary: true }));
    const touch = type => {
        try {
            const t = new Touch({ identifier: 1, target, clientX: at.clientX, clientY: at.clientY, pageX: at.clientX + scrollX, pageY: at.clientY + scrollY });
            const list = type === 'touchend' ? [] : [t];
            return target.dispatchEvent(new TouchEvent(type, { ...at, touches: list, targetTouches: list, changedTouches: [t] }));
        } catch { return true; } // no Touch constructor here — pointer and mouse events carry the tap
    };
    forwarding = true;
    try {
        const downOk = pointer('pointerdown', 1);
        touch('touchstart');
        pointer('pointerup', 0);
        if (!touch('touchend')) return; // the button handled the touch and cancelled the mouse events, as a browser would
        if (downOk) {
            target.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
            target.dispatchEvent(new MouseEvent('mouseup', { ...at, buttons: 0 }));
        }
        target.dispatchEvent(new MouseEvent('click', { ...at, detail: 1 }));
    } finally {
        forwarding = false;
    }
}

/** Keep every tray button in its slot — also after its extension re-creates or re-appends it. */
function syncTray() {
    const s = settings();
    if (!s.enabled) { releaseAll(); return; }
    for (const item of s.tray) {
        const rec = live.get(item.id);
        const slot = slotFor(item);
        if (!slot.isConnected) panel.querySelector('.qd_tray').appendChild(slot); // never park a button off-DOM
        if (rec?.el.isConnected && (item.proxy ? rec.el.dataset.qdProxy && !slot.contains(rec.el) : slot.contains(rec.el))) continue;
        if (rec && !rec.el.isConnected) { rec.obs?.disconnect(); live.delete(item.id); }
        const el = live.get(item.id)?.el
            ?? queryAll(item.sel).find(x => !x.dataset.qdTray || x.dataset.qdTray === item.id);
        if (el && !el.contains(panel)) adopt(item, el);
    }
    updateBadge();
    updateTrayVisibility();
}

function trayElementGone(el) {
    return !el || el.hidden || getComputedStyle(el).display === 'none';
}

function updateTrayVisibility() {
    if (!panel) return;
    let any = false;
    for (const item of settings().tray) {
        const slot = slots.get(item.id);
        if (!slot) continue;
        const gone = trayElementGone(live.get(item.id)?.el);
        slot.classList.toggle('qd_gone', gone);
        any ||= !gone;
    }
    panel.querySelector('.qd_tray').classList.toggle('qd_empty', !any);
}

/** Dot on the launcher when a tray button reports trouble (data-state="attention", as Chat Auto Backup does). */
function updateBadge() {
    if (!launcher) return;
    let status = '';
    if (settings().statusDot) {
        for (const { el } of live.values()) {
            const st = String(el.dataset.state ?? '').toLowerCase();
            if (['attention', 'error', 'warning', 'alert'].includes(st)) { status = 'attention'; break; }
            if (['waiting', 'busy', 'saving'].includes(st)) status = 'waiting';
        }
    }
    launcher.dataset.status = status;
}

let syncTimer = null;
const domObserver = new MutationObserver(() => {
    if (syncTimer || !settings().tray.length) return;
    syncTimer = setTimeout(() => { syncTimer = null; syncTray(); }, 150);
});

// ---------------------------------------------------------------- pick mode (long-press a button)

let pick = null; // { kind, rebindId, path, timer, down, eatUntil, chosen, commitTimer }
let pickbar = null;
let hl = null;

const PICK_EVENTS = {
    pointerdown: onPickDown,
    pointermove: onPickMove,
    pointerup: onPickUp,
    pointercancel: onPickCancel,
    mouseup: onPickEat,
    touchend: onPickEat,
    click: onPickEat,
    contextmenu: onPickEat,
};

function ensurePickbar() {
    if (pickbar) return;
    pickbar = document.createElement('div');
    pickbar.id = 'qd_pickbar';
    pickbar.innerHTML = `
        <i class="fa-solid fa-hand-pointer"></i>
        <span class="qd_pick_msg"></span>
        <div class="menu_button qd_pick_move" title="ย้ายแถบนี้ไปบน/ล่าง ถ้าบังปุ่มที่ต้องการ"><i class="fa-solid fa-up-down"></i></div>
        <div class="menu_button qd_pick_cancel" title="ยกเลิก"><i class="fa-solid fa-xmark"></i></div>`;
    document.body.appendChild(pickbar);
    hl = document.createElement('div');
    hl.id = 'qd_hl';
    document.body.appendChild(hl);

    pickbar.querySelector('.qd_pick_cancel').addEventListener('click', () => endPick());
    pickbar.querySelector('.qd_pick_move').addEventListener('click', () => {
        const s = settings();
        s.pickbarBottom = !pickbar.classList.contains('qd_bottom');
        save();
        pickbar.classList.remove('qd_mid');
        pickbar.classList.toggle('qd_bottom', s.pickbarBottom);
    });
}

function startPick(kind, rebindId = null) {
    if (pick) endPick();
    closePanel();
    ensurePickbar();
    pick = { kind, rebindId, path: [], timer: null, down: null, eatUntil: 0, chosen: null, commitTimer: null };
    document.documentElement.classList.add('qd_picking');
    pickbar.classList.add('qd_show');
    pickbar.classList.toggle('qd_bottom', !!settings().pickbarBottom);
    for (const [type, fn] of Object.entries(PICK_EVENTS)) window.addEventListener(type, fn, { capture: true, passive: false });
    pickbar.querySelector('.qd_pick_msg').textContent = kind === 'sc'
        ? 'เปิดเมนูได้ตามปกติ แล้วกดค้างที่ปุ่มที่อยากทำเป็นช็อตคัท · แตะปุ่มหลักเพื่อยกเลิก'
        : 'กดค้างที่ปุ่มลอยที่อยากเก็บเข้า dock · แตะปุ่มหลักเพื่อยกเลิก';
    hl.classList.remove('qd_show');
    if (kind === 'tray') dodgeFloating();
}

/** Don't sit on top of the floating buttons the user is about to long-press. */
function dodgeFloating() {
    const floating = scanFloating().map(el => el.getBoundingClientRect());
    const covers = () => {
        const b = pickbar.getBoundingClientRect();
        return floating.some(r => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top);
    };
    const pref = settings().pickbarBottom ? 'qd_bottom' : '';
    for (const spot of [pref, pref ? '' : 'qd_bottom', 'qd_mid']) {
        pickbar.classList.remove('qd_bottom', 'qd_mid');
        if (spot) pickbar.classList.add(spot);
        if (!covers()) return;
    }
    pickbar.classList.remove('qd_bottom', 'qd_mid');
    if (pref) pickbar.classList.add(pref);
}

function endPick() {
    if (!pick) return;
    clearTimeout(pick.timer);
    clearTimeout(pick.commitTimer);
    for (const [type, fn] of Object.entries(PICK_EVENTS)) window.removeEventListener(type, fn, { capture: true });
    pick = null;
    document.documentElement.classList.remove('qd_picking');
    pickbar?.classList.remove('qd_show');
    hl?.classList.remove('qd_show');
}

const inPickbar = e => !!e.target?.closest?.('#qd_pickbar');
const eat = e => { if (e.cancelable) e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };

function onPickDown(e) {
    if (!pick || inPickbar(e) || e.button > 0) return;
    if (pick.chosen) { commitPick(); return; }            // previous press finished without a pointerup
    if (pick.eatUntil === Infinity) pick.eatUntil = 0;
    clearTimeout(pick.timer);
    pick.down = { x: e.clientX, y: e.clientY, id: e.pointerId, target: e.target };
    pick.timer = setTimeout(fireLongPress, LONG_PRESS_MS);
}

function onPickMove(e) {
    if (!pick?.down || e.pointerId !== pick.down.id) return;
    if (Math.hypot(e.clientX - pick.down.x, e.clientY - pick.down.y) > MOVE_TOLERANCE) {
        clearTimeout(pick.timer);
        pick.down = null;
    }
}

/** Finger lifted after a successful long-press: swallow this release, then save. */
function releaseAfterLongPress() {
    pick.eatUntil = performance.now() + 450;
    clearTimeout(pick.commitTimer);
    pick.commitTimer = setTimeout(commitPick, 350);
}

function onPickUp(e) {
    if (!pick) return;
    if (pick.down && e.pointerId === pick.down.id) { clearTimeout(pick.timer); pick.down = null; }
    if (pick.eatUntil === Infinity && !inPickbar(e)) { eat(e); releaseAfterLongPress(); }
}

function onPickCancel(e) {
    if (!pick || !e.isTrusted) return;
    if (pick.down && e.pointerId === pick.down.id) { clearTimeout(pick.timer); pick.down = null; }
    if (pick.eatUntil === Infinity) releaseAfterLongPress();
}

function onPickEat(e) {
    if (!pick || inPickbar(e)) return;
    if (e.type === 'contextmenu') { e.preventDefault(); return; }
    if (performance.now() < pick.eatUntil || pick.eatUntil === Infinity) { eat(e); return; }
    if (e.type === 'click' && e.isTrusted && pick.kind === 'sc' && !isOwn(e.target)) {
        const el = clickableOf(e.target);
        if (!el) return;
        const sel = buildSelector(el);
        if (pick.path.at(-1) !== sel) pick.path.push(sel);
        if (pick.path.length > 8) pick.path.shift();
    }
}

function fireLongPress() {
    if (!pick?.down) return;
    const { target, id } = pick.down;
    pick.down = null;
    if (!target || isOwn(target)) return;
    pick.eatUntil = Infinity;
    // Tell the pressed button its press is over, so e.g. drag handlers don't fire on release.
    try { target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: id, isPrimary: true })); } catch { /* ignore */ }
    let el = pick.kind === 'tray' ? floatingRootOf(target) : clickableOf(target);
    if (el && pick.kind === 'sc') {
        const r = el.getBoundingClientRect(), { vw, vh } = viewportSize();
        if (r.width > vw * 0.6 && r.height > vh * 0.4) el = null; // a whole panel, not a button
    }
    if (!el) {
        toast.warn(pick.kind === 'tray' ? 'ตรงนี้ไม่ใช่ปุ่มลอย ลองกดค้างที่ปุ่มลอยของ extension' : 'เลือกปุ่มนี้ไม่ได้ ลองปุ่มอื่น');
        return;
    }
    if (pick.kind === 'tray' && el.dataset.qdTray) { toast.info('ปุ่มนี้อยู่ใน dock แล้ว'); return; }
    navigator.vibrate?.(15);
    pick.chosen = el;
    const r = el.getBoundingClientRect();
    Object.assign(hl.style, { left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
    hl.classList.add('qd_show');
    pickbar.querySelector('.qd_pick_msg').textContent = 'ได้แล้ว — ยกนิ้วขึ้นเพื่อบันทึก';
    // Safety net if the browser never reports the finger lifting.
    clearTimeout(pick.commitTimer);
    pick.commitTimer = setTimeout(commitPick, 4000);
}

function pickPath(targetSel) {
    return pick.path.filter(p => p !== targetSel).slice(-MAX_PATH);
}

/** Save the picked button straight away, then open the editor so it can be renamed. */
function commitPick() {
    if (!pick?.chosen) return;
    const s = settings();
    const { kind, rebindId, chosen: el } = pick;
    let editId = null;
    if (kind === 'sc') {
        const sel = buildSelector(el);
        const existing = rebindId ? s.shortcuts.find(x => x.id === rebindId) : null;
        if (existing) {
            Object.assign(existing, { sel, path: pickPath(sel) });
            delete existing.builtin;
            editId = existing.id;
        } else {
            editId = newId('s');
            s.shortcuts.push({ id: editId, label: labelOf(el), icon: iconOf(el), sel, path: pickPath(sel) });
        }
    } else {
        const sel = buildSelector(el, { structural: false }) ?? buildSelector(el);
        const dup = s.tray.find(x => x.sel === sel);
        if (dup) {
            toast.info('ปุ่มนี้อยู่ใน dock แล้ว');
            editId = dup.id;
        } else {
            editId = newId('t');
            s.tray.push({ id: editId, label: labelOf(el), sel });
            if (!buildSelector(el, { structural: false })) toast.warn('ปุ่มนี้ไม่มี id ที่แน่นอน หลังรีโหลดอาจหาไม่เจอ');
        }
    }
    save();
    endPick();
    openPanel();
    setEditing(true);
    openEditor(kind, editId);
    renderSettingsLists();
}

// ---------------------------------------------------------------- settings panel

function colorRow(id, label, key, which) {
    return `<label for="${id}">${label}</label>
        <div class="qd_colorpick">
            <select id="${id}" class="text_pole">${Object.entries(COLOR_SOURCES).map(([k, [name]]) => `<option value="${k}">${esc(name)}</option>`).join('')}</select>
            <input type="color" id="${id}_pick" aria-label="${label} (กำหนดเอง)">
        </div>`;
}

const options = obj => Object.entries(obj).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');

function renderSettings() {
    const s = settings();
    const html = `
    <div id="qd_settings" class="qd_settings">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Quick Dock <small class="qd_version">v${VERSION}</small></b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <label class="checkbox_label"><input type="checkbox" id="qd_enabled"> เปิดใช้ Quick Dock</label>
                <div class="qd_set_grid">
                    <label for="qd_layout">รูปแบบช็อตคัท</label>
                    <select id="qd_layout" class="text_pole">
                        <option value="arc">วงโค้งรอบปุ่ม (นิ้วโป้ง)</option>
                        <option value="grid">แผงตาราง</option>
                    </select>
                    <label for="qd_size">ขนาดปุ่มหลัก (px)</label>
                    <input type="number" id="qd_size" class="text_pole" min="28" max="90" step="1">
                    <label for="qd_cols">ช็อตคัทต่อแถว (แผงตาราง)</label>
                    <input type="number" id="qd_cols" class="text_pole" min="2" max="8" step="1">
                    <label for="qd_traycols">ปุ่มลอยต่อแถว (ถาด)</label>
                    <select id="qd_traycols" class="text_pole">
                        <option value="0">อัตโนมัติ</option>
                        ${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}">${n}</option>`).join('')}
                    </select>
                </div>
                <div class="qd_set_title">ไอคอนปุ่มหลัก</div>
                <div class="qd_set_iconrow">
                    <span id="qd_icon_prev" class="qd_set_iconprev"></span>
                    <input type="text" id="qd_icon" class="text_pole" placeholder="อีโมจิ · fa-solid fa-bolt · ลิงก์รูป">
                    <div id="qd_icon_img" class="menu_button qd_inline_btn" title="ใช้รูปภาพจากเครื่อง (PNG พื้นใส หรือ GIF ได้)"><i class="fa-solid fa-image"></i> รูป</div>
                    <input type="file" id="qd_icon_file" accept="image/*" hidden>
                </div>
                <div id="qd_icon_grid" class="qd_icongrid">${iconGridHTML()}</div>
                <label class="checkbox_label"><input type="checkbox" id="qd_close_sc"> ปิดแผงหลังกดช็อตคัท</label>
                <label class="checkbox_label"><input type="checkbox" id="qd_close_tray"> ปิดแผงหลังกดปุ่มลอยใน dock</label>
                <label class="checkbox_label" title="เช่น Chat Auto Backup ขึ้น Attention! ปุ่มหลักจะมีจุดแดงกระพริบ แม้ปิดแผงอยู่"><input type="checkbox" id="qd_dot"> จุดแจ้งสถานะบนปุ่มหลัก</label>
                <div class="qd_set_title">หน้าตา <div id="qd_preview" class="menu_button qd_inline_btn" title="เปิด dock ค้างไว้ระหว่างปรับ"><i class="fa-solid fa-eye"></i> ดูตัวอย่าง</div></div>
                <div class="qd_set_grid">
                    <label for="qd_labelmode">ชื่อใต้ปุ่มช็อตคัท</label>
                    <select id="qd_labelmode" class="text_pole">
                        <option value="show">แสดง</option>
                        <option value="hide">ไม่แสดง</option>
                        <option value="edit">แสดงเฉพาะตอนแก้ไข</option>
                    </select>
                    <label for="qd_itemsize">ขนาดปุ่มช็อตคัท (px)</label>
                    <input type="number" id="qd_itemsize" class="text_pole" min="30" max="80" step="1">
                    <label for="qd_iconscale">ขนาดไอคอน (% ของปุ่ม)</label>
                    <input type="number" id="qd_iconscale" class="text_pole" min="25" max="75" step="1">
                    ${colorRow('qd_c_icon', 'สีไอคอน', 'iconColor', 'icon')}
                    ${colorRow('qd_c_bg', 'สีพื้นปุ่ม', 'bgColor', 'bg')}
                    ${colorRow('qd_c_border', 'สีขอบ', 'borderColor', 'border')}
                    ${colorRow('qd_c_accent', 'สีเน้น (ตอนกด/เลือก)', 'accentColor', 'accent')}
                    <label for="qd_bgop">ความทึบพื้นปุ่ม <output id="qd_bgop_out"></output></label>
                    <input type="range" id="qd_bgop" min="0" max="100" step="5">
                    <label for="qd_idleop">ความทึบปุ่มหลักตอนปิด <output id="qd_idleop_out"></output></label>
                    <input type="range" id="qd_idleop" min="15" max="100" step="5">
                    <label for="qd_fx">เอฟเฟกต์ตอนชี้/กด</label>
                    <select id="qd_fx" class="text_pole">${options(FX)}</select>
                </div>
                <div class="qd_set_title">ตกแต่งปุ่ม (ปุ่มหลัก + ช็อตคัทในวงโค้ง)</div>
                <div class="qd_set_grid">
                    <label for="qd_preset">ชุดสำเร็จรูป</label>
                    <select id="qd_preset" class="text_pole"><option value="">— เลือกเพื่อใช้ —</option>${Object.entries(PRESETS).map(([k, [name]]) => `<option value="${k}">${esc(name)}</option>`).join('')}</select>
                    <label for="qd_shape">รูปทรง</label>
                    <select id="qd_shape" class="text_pole">${Object.entries(SHAPES).map(([k, [name]]) => `<option value="${k}">${esc(name)}</option>`).join('')}</select>
                    <label for="qd_face">ลายพื้นปุ่ม</label>
                    <select id="qd_face" class="text_pole">${options(FACES)}</select>
                    ${colorRow('qd_c_grad', 'สีไล่เฉด (ลายไล่เฉดสี)', 'gradColor', 'grad')}
                    <label for="qd_bw">ความหนาขอบ <output id="qd_bw_out"></output></label>
                    <input type="range" id="qd_bw" min="0" max="4" step="1">
                    <label for="qd_bstyle">ลายเส้นขอบ</label>
                    <select id="qd_bstyle" class="text_pole">${options(BORDER_STYLES)}</select>
                    <label for="qd_glow">เรืองแสงรอบปุ่ม (สีเน้น)</label>
                    <select id="qd_glow" class="text_pole">${options(GLOWS)}</select>
                    <label for="qd_iconfx">เอฟเฟกต์ไอคอน</label>
                    <select id="qd_iconfx" class="text_pole">${options(ICON_FX)}</select>
                    <label for="qd_imgfit">ไอคอนที่เป็นรูปภาพ</label>
                    <select id="qd_imgfit" class="text_pole">${options(IMAGE_FITS)}</select>
                    <label for="qd_imgscale">ขนาดรูปภาพ <output id="qd_imgscale_out"></output></label>
                    <input type="range" id="qd_imgscale" min="50" max="200" step="5">
                </div>
                <label class="checkbox_label"><input type="checkbox" id="qd_shadow"> เงาใต้ปุ่ม</label>
                <label class="checkbox_label" title="สวยขึ้นแต่กิน GPU โดยเฉพาะบนมือถือ"><input type="checkbox" id="qd_blur"> เบลอพื้นหลังใต้ปุ่ม (กิน GPU)</label>
                <div class="qd_set_grid">
                    <label for="qd_blurpx">ระดับเบลอใต้ปุ่ม <output id="qd_blurpx_out"></output></label>
                    <input type="range" id="qd_blurpx" min="1" max="30" step="1">
                </div>
                <div class="qd_set_title">หน้าตาถาด dock (ปุ่มลอย + แถบล่าง)</div>
                <div class="qd_set_grid">
                    ${colorRow('qd_c_cardtext', 'สีตัวอักษร', 'cardTextColor', 'cardText')}
                    ${colorRow('qd_c_cardbg', 'สีพื้นถาด', 'cardBgColor', 'cardBg')}
                    ${colorRow('qd_c_cardborder', 'สีขอบถาด', 'cardBorderColor', 'cardBorder')}
                    <label for="qd_cardop">ความทึบพื้นถาด <output id="qd_cardop_out"></output></label>
                    <input type="range" id="qd_cardop" min="0" max="100" step="5">
                </div>
                <label class="checkbox_label"><input type="checkbox" id="qd_cardshadow"> เงาใต้ถาด</label>
                <label class="checkbox_label" title="สวยขึ้นแต่กิน GPU โดยเฉพาะบนมือถือ"><input type="checkbox" id="qd_cardblur"> เบลอพื้นหลังใต้ถาด (กิน GPU)</label>
                <div class="qd_set_grid">
                    <label for="qd_cardblurpx">ระดับเบลอใต้ถาด <output id="qd_cardblurpx_out"></output></label>
                    <input type="range" id="qd_cardblurpx" min="1" max="30" step="1">
                </div>
                <div class="qd_set_btns"><div id="qd_look_reset" class="menu_button"><i class="fa-solid fa-rotate-left"></i> คืนค่าหน้าตาเริ่มต้น</div></div>
                <div class="qd_set_btns">
                    <div id="qd_add_sc" class="menu_button"><i class="fa-solid fa-plus"></i> เพิ่มช็อตคัท</div>
                    <div id="qd_add_tray" class="menu_button"><i class="fa-solid fa-inbox"></i> เก็บปุ่มลอย</div>
                    <div id="qd_scan" class="menu_button" title="หาปุ่มลอยบนหน้าจอให้อัตโนมัติ"><i class="fa-solid fa-magnifying-glass"></i> ค้นหาปุ่มลอย</div>
                    <div id="qd_reset_pos" class="menu_button" title="ย้ายปุ่มหลักไปมุมขวาล่าง"><i class="fa-solid fa-crosshairs"></i> รีเซ็ตตำแหน่ง</div>
                    <div id="qd_diag" class="menu_button" title="ทดลองเปิด Quick Dock แล้ววัดว่าเกิดอะไรขึ้น ได้รายงานไว้คัดลอกส่งให้คนแก้"><i class="fa-solid fa-stethoscope"></i> ตรวจปัญหา</div>
                </div>
                <div id="qd_diagbox" class="qd_diagbox" hidden>
                    <textarea class="text_pole" readonly rows="10"></textarea>
                    <div id="qd_diagcopy" class="menu_button"><i class="fa-solid fa-copy"></i> คัดลอกรายงาน</div>
                </div>
                <div id="qd_scan_result" class="qd_set_list"></div>
                <div class="qd_set_title">ช็อตคัท</div>
                <div id="qd_list_sc" class="qd_set_list"></div>
                <div class="qd_set_title">ปุ่มลอยใน dock</div>
                <div id="qd_list_tray" class="qd_set_list"></div>
                <small class="qd_note">ถือมือถือมือขวา: ลากปุ่มหลักไปขอบขวาล่าง ช็อตคัทจะกางเป็นวงโค้งในระยะนิ้วโป้ง · ช็อตคัทแรก ๆ อยู่ใกล้นิ้วที่สุด · กดค้างปุ่มหลักเพื่อเปลี่ยนไอคอน</small>
            </div>
        </div>
    </div>`;
    const host = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', html);

    const $ = id => document.getElementById(id);
    const bindCheck = (id, key, after) => {
        $(id).checked = !!s[key];
        $(id).addEventListener('change', e => { s[key] = e.target.checked; save(); after?.(); });
    };
    const bindNum = (id, key, lo, hi) => {
        $(id).value = s[key];
        $(id).addEventListener('change', e => {
            const v = Math.round(Number(e.target.value));
            s[key] = Number.isFinite(v) ? clamp(v, lo, hi) : DEFAULTS[key];
            e.target.value = s[key];
            save();
            applyLook();
            if (isOpen()) renderPanel();
        });
    };
    bindCheck('qd_enabled', 'enabled', () => { applyLook(); if (s.enabled) syncTray(); else { closePanel(); releaseAll(); } });
    const restyle = () => { applyLook(); if (isOpen()) renderPanel(); };
    bindCheck('qd_shadow', 'shadow', restyle);
    bindCheck('qd_blur', 'blur', restyle);
    bindCheck('qd_cardshadow', 'cardShadow', restyle);
    bindCheck('qd_cardblur', 'cardBlur', restyle);
    const bindSelect = (id, key) => {
        $(id).value = s[key];
        $(id).addEventListener('change', e => { s[key] = e.target.value; save(); restyle(); });
    };
    bindSelect('qd_labelmode', 'labelMode');
    bindSelect('qd_fx', 'fx');
    bindSelect('qd_shape', 'shape');
    bindSelect('qd_face', 'faceStyle');
    bindSelect('qd_bstyle', 'borderStyle');
    bindSelect('qd_glow', 'glow');
    bindSelect('qd_iconfx', 'iconFx');
    bindSelect('qd_imgfit', 'imageFit');
    bindNum('qd_itemsize', 'itemSize', 30, 80);
    bindNum('qd_iconscale', 'iconScale', 25, 75);
    const bindRange = (id, key, unit = '%') => {
        const out = $(`${id}_out`);
        const show = () => { $(id).value = s[key]; out.textContent = `${s[key]}${unit}`; };
        show();
        $(id).addEventListener('input', e => { s[key] = Number(e.target.value); out.textContent = `${s[key]}${unit}`; save(); applyLook(); });
        return show;
    };
    const showRanges = [
        bindRange('qd_cardblurpx', 'cardBlurPx', 'px'), bindRange('qd_blurpx', 'blurPx', 'px'),
        bindRange('qd_bgop', 'bgOpacity'), bindRange('qd_idleop', 'idleOpacity'), bindRange('qd_cardop', 'cardBgOpacity'), bindRange('qd_bw', 'borderWidth', 'px'), bindRange('qd_imgscale', 'imageScale'),
    ];
    const colorInputs = [['qd_c_icon', 'iconColor', 'icon'], ['qd_c_bg', 'bgColor', 'bg'], ['qd_c_border', 'borderColor', 'border'], ['qd_c_accent', 'accentColor', 'accent'], ['qd_c_grad', 'gradColor', 'grad'],
        ['qd_c_cardtext', 'cardTextColor', 'cardText'], ['qd_c_cardbg', 'cardBgColor', 'cardBg'], ['qd_c_cardborder', 'cardBorderColor', 'cardBorder']];
    const showColors = () => colorInputs.forEach(([id, key, which]) => {
        $(id).value = s[key];
        $(`${id}_pick`).value = s.customColors[which];
        $(`${id}_pick`).hidden = s[key] !== 'custom';
    });
    for (const [id, key, which] of colorInputs) {
        $(id).addEventListener('change', e => { s[key] = e.target.value; save(); showColors(); applyLook(); });
        $(`${id}_pick`).addEventListener('input', e => { s.customColors[which] = e.target.value; save(); applyLook(); });
    }
    showColors();
    $('qd_preview').addEventListener('click', () => openPanel());
    const syncLook = () => {
        for (const [id, key] of [['qd_labelmode', 'labelMode'], ['qd_fx', 'fx'], ['qd_itemsize', 'itemSize'], ['qd_iconscale', 'iconScale'],
            ['qd_shape', 'shape'], ['qd_face', 'faceStyle'], ['qd_bstyle', 'borderStyle'], ['qd_glow', 'glow'], ['qd_iconfx', 'iconFx'], ['qd_imgfit', 'imageFit']]) $(id).value = s[key];
        for (const [id, key] of [['qd_shadow', 'shadow'], ['qd_blur', 'blur'], ['qd_cardshadow', 'cardShadow'], ['qd_cardblur', 'cardBlur']]) $(id).checked = !!s[key];
        showRanges.forEach(show => show());
        showColors();
        restyle();
    };
    $('qd_preset').addEventListener('change', e => {
        const [, look] = PRESETS[e.target.value] ?? [];
        e.target.value = '';
        if (!look) return;
        const { accentBorder, ...rest } = look;
        Object.assign(s, rest);
        if (accentBorder) {
            s.borderColor = s.accentColor === 'auto' ? 'auto_accent' : s.accentColor;
            if (s.accentColor === 'custom') s.customColors.border = s.customColors.accent;
        }
        save();
        syncLook();
        if (!isOpen()) openPanel();
    });
    $('qd_look_reset').addEventListener('click', () => {
        for (const k of ['labelMode', 'itemSize', 'iconScale', 'iconColor', 'bgColor', 'borderColor', 'accentColor', 'bgOpacity', 'idleOpacity', 'blur', 'blurPx', 'shadow', 'fx',
            'shape', 'faceStyle', 'gradColor', 'borderWidth', 'borderStyle', 'glow', 'iconFx', 'imageFit', 'imageScale',
            'cardTextColor', 'cardBgColor', 'cardBorderColor', 'cardBgOpacity', 'cardBlur', 'cardBlurPx', 'cardShadow']) s[k] = DEFAULTS[k];
        s.customColors = { ...DEFAULTS.customColors };
        save();
        syncLook();
    });
    bindCheck('qd_close_sc', 'closeOnShortcut');
    bindCheck('qd_close_tray', 'closeOnTray');
    bindCheck('qd_dot', 'statusDot', updateBadge);
    bindNum('qd_size', 'size', 28, 90);
    bindNum('qd_cols', 'columns', 2, 8);
    $('qd_traycols').value = String(clamp(Math.round(Number(s.trayColumns)) || 0, 0, 8));
    $('qd_traycols').addEventListener('change', e => {
        s.trayColumns = clamp(Math.round(Number(e.target.value)) || 0, 0, 8);
        save();
        applyLook();
        if (isOpen()) placePanel();
    });
    $('qd_layout').value = s.layout;
    $('qd_layout').addEventListener('change', e => { s.layout = e.target.value === 'grid' ? 'grid' : 'arc'; save(); if (isOpen()) renderPanel(); });

    const setLauncherIcon = v => {
        s.icon = cleanIcon(v) || DEFAULTS.icon;
        save();
        applyLook();
        syncSettingsIcon();
    };
    $('qd_icon').addEventListener('change', e => setLauncherIcon(e.target.value));
    wireImagePicker($('qd_icon_img'), $('qd_icon_file'), setLauncherIcon);
    $('qd_icon_grid').addEventListener('click', e => {
        const ic = e.target.closest('[data-icon]')?.dataset.icon;
        if (ic) setLauncherIcon(ic);
    });
    syncSettingsIcon();

    $('qd_add_sc').addEventListener('click', () => startPick('sc'));
    $('qd_add_tray').addEventListener('click', () => startPick('tray'));
    $('qd_reset_pos').addEventListener('click', () => { s.pos = { ...DEFAULTS.pos }; save(); placeLauncher(); });
    $('qd_scan').addEventListener('click', renderScan);
    $('qd_diag').addEventListener('click', async () => {
        let text;
        try { text = await runDiagnostics(); } catch (err) { text = `ตรวจไม่สำเร็จ: ${err?.stack || err}\n${diagLog.join('\n')}`; }
        $('qd_diagbox').hidden = false;
        $('qd_diagbox').querySelector('textarea').value = text;
    });
    $('qd_diagcopy').addEventListener('click', async () => {
        const ta = $('qd_diagbox').querySelector('textarea');
        try { await navigator.clipboard.writeText(ta.value); globalThis.toastr?.success('คัดลอกรายงานแล้ว', '', { timeOut: 1500 }); }
        catch { ta.focus(); ta.select(); globalThis.toastr?.info('เลือกข้อความไว้แล้ว กดคัดลอกเองได้เลย'); }
    });
    renderSettingsLists();
}

function syncSettingsIcon() {
    const s = settings();
    const prev = document.getElementById('qd_icon_prev');
    const inp = document.getElementById('qd_icon');
    if (prev) prev.innerHTML = iconHTML(s.icon);
    if (inp) showIconInput(inp, s.icon);
}

function renderScan() {
    const box = document.getElementById('qd_scan_result');
    if (!box) return;
    const found = scanFloating();
    if (!found.length) {
        box.innerHTML = '<div class="qd_set_row"><i>ไม่พบปุ่มลอยบนหน้าจอตอนนี้ (บางปุ่มจะขึ้นเมื่อเปิดแชทแล้ว) — ใช้ “เก็บปุ่มลอย” แล้วกดค้างที่ปุ่มแทนได้</i></div>';
        return;
    }
    box.innerHTML = found.map((el, i) => {
        const sel = buildSelector(el, { structural: false });
        return `<div class="qd_set_row" data-i="${i}">
            <span class="qd_set_name"><b>${esc(labelOf(el))}</b> <code>${esc(sel ?? buildSelector(el))}</code></span>
            <div class="menu_button qd_scan_show" title="กระพริบปุ่มนี้บนจอ"><i class="fa-solid fa-eye"></i></div>
            <div class="menu_button qd_scan_add" title="เก็บเข้า dock"><i class="fa-solid fa-inbox"></i></div>
        </div>`;
    }).join('');
    box.querySelectorAll('.qd_set_row').forEach(row => {
        const el = found[Number(row.dataset.i)];
        row.querySelector('.qd_scan_show').addEventListener('click', () => {
            el.classList.add('qd_flash');
            setTimeout(() => el.classList.remove('qd_flash'), 1600);
        });
        row.querySelector('.qd_scan_add').addEventListener('click', () => {
            const s = settings();
            const sel = buildSelector(el, { structural: false }) ?? buildSelector(el);
            if (!s.tray.some(x => x.sel === sel)) s.tray.push({ id: newId('t'), label: labelOf(el), sel });
            save();
            syncTray();
            row.remove();
            renderSettingsLists();
            toast.ok(`เก็บ “${esc(labelOf(el))}” เข้า dock แล้ว`);
        });
    });
}

function renderSettingsLists() {
    const s = settings();
    const scBox = document.getElementById('qd_list_sc');
    const trBox = document.getElementById('qd_list_tray');
    if (!scBox || !trBox) return;
    scBox.innerHTML = s.shortcuts.length
        ? s.shortcuts.map(sc => `<div class="qd_set_row" data-id="${esc(sc.id)}">
            <span class="qd_set_ic">${iconHTML(sc.icon)}</span>
            <span class="qd_set_name"><b>${esc(sc.label)}</b> ${sc.builtin ? `<small>(${esc(BUILTINS[sc.builtin]?.hint ?? '')})</small>` : `<code>${esc(sc.sel)}</code>`}${sc.path?.length ? ` <small>(+เปิดเมนู ${sc.path.length} ขั้น)</small>` : ''}</span>
            <div class="menu_button qd_row_del" title="ลบ"><i class="fa-solid fa-trash"></i></div></div>`).join('')
        : '<div class="qd_set_row"><i>ยังไม่มี</i></div>';
    trBox.innerHTML = s.tray.length
        ? s.tray.map(t => `<div class="qd_set_row" data-id="${esc(t.id)}">
            <span class="qd_set_ic"><i class="fa-solid ${live.has(t.id) ? 'fa-circle-check' : 'fa-circle-question'}" title="${live.has(t.id) ? 'อยู่ใน dock' : 'ยังไม่พบปุ่มนี้บนหน้า'}"></i></span>
            <span class="qd_set_name"><b>${esc(t.label)}</b> <code>${esc(t.sel)}</code></span>
            <div class="menu_button qd_row_del" title="คืนปุ่มนี้กลับไปลอยบนจอ"><i class="fa-solid fa-arrow-up-from-bracket"></i></div></div>`).join('')
        : '<div class="qd_set_row"><i>ยังไม่มี</i></div>';
    scBox.querySelectorAll('.qd_row_del').forEach(b => b.addEventListener('click', () => {
        removeShortcut(b.closest('.qd_set_row').dataset.id);
        renderSettingsLists();
        if (isOpen()) renderPanel();
    }));
    trBox.querySelectorAll('.qd_row_del').forEach(b => b.addEventListener('click', () => {
        removeTrayItem(b.closest('.qd_set_row').dataset.id);
        renderSettingsLists();
        if (isOpen()) renderPanel();
    }));
}

// ---------------------------------------------------------------- stale-code check
//
// SillyTavern loads extension files by a fixed URL, and a home-screen web app
// on iOS rarely does a real reload, so after "Update" the old code can keep
// running for a long time. Compare with the manifest on the server; if it is
// newer, refresh the cached files explicitly and reload.

let versionCheckedAt = 0;
let versionToastShown = false;

async function checkForNewVersion() {
    if (versionToastShown || Date.now() - versionCheckedAt < 10 * 60_000) return;
    versionCheckedAt = Date.now();
    let remote;
    try {
        const res = await fetch(new URL('manifest.json', BASE_URL), { cache: 'no-store' });
        if (!res.ok) return;
        remote = String((await res.json())?.version ?? '');
    } catch { return; }
    if (!remote || remote === VERSION) return;
    versionToastShown = true;
    toast.info(`ติดตั้ง v${esc(remote)} ไว้แล้ว แต่หน้านี้ยังรัน v${VERSION} อยู่<br>แตะที่นี่เพื่อโหลดเวอร์ชันใหม่`, {
        timeOut: 0, extendedTimeOut: 0, closeButton: true, escapeHtml: false,
        onclick: () => reloadWithFreshFiles(),
    });
}

async function reloadWithFreshFiles() {
    try {
        // cache: 'reload' fetches from the server and overwrites the browser's cached copy,
        // so the page reload below picks up the new files.
        await Promise.all(['index.js', 'theme-palette.js', 'float-colors.js', 'layout-diagnostics.js', 'style.css', 'manifest.json'].map(f =>
            fetch(new URL(f, BASE_URL), { cache: 'reload' }).catch(() => null)));
    } finally {
        location.reload();
    }
}

function registerDebugCommand() {
    try {
        const c = ctx();
        if (!c.SlashCommandParser?.addCommandObject || !c.SlashCommand?.fromProps) return;
        c.SlashCommandParser.addCommandObject(c.SlashCommand.fromProps({
            name: 'qd-debug',
            callback: async () => runDiagnostics(),
            helpString: 'ตรวจปัญหา Quick Dock แล้วคืนรายงาน (ดูหรือคัดลอกได้จาก Extensions → Quick Dock → ตรวจปัญหา)',
        }));
    } catch (err) { console.warn(LOG, 'slash command', err); }
}

// ---------------------------------------------------------------- init

function init() {
    // สีที่อ่านออกเสมอสำหรับแถบคำแนะนำและหน้าตั้งค่า (ดู theme-palette.js)
    // ปุ่มและการ์ด dock ใช้หน้าตาที่ผู้ใช้ตั้งไว้ ช่องสีที่เลือก "ปรับตามธีม" ก็คำนวณจากชุดนี้
    // สีปุ่มและถาดแบบ "ปรับตามธีม" ก็ดึงจากชุดนี้ (float-colors.js) แล้วคำนวณใหม่เมื่อเปลี่ยนธีม
    try { palette = installThemePalette({ prefix: 'qd' }); palette.onChange(() => { if (launcher) applyLook(); }); } catch (err) { console.warn(LOG, 'theme palette', err); }
    if (document.getElementById('qd_launcher')) return; // loaded twice
    settings();
    buildUI();
    applyLook();
    renderSettings();
    renderPanel();
    syncTray();
    registerDebugCommand();
    domObserver.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('touchstart', () => {}, { passive: true }); // lets iOS Safari apply :active (press effects)
    const { eventSource, event_types: E } = ctx();
    if (E?.APP_READY) eventSource.on(E.APP_READY, () => { syncTray(); renderSettingsLists(); });
    if (E?.CHAT_CHANGED) eventSource.on(E.CHAT_CHANGED, () => syncTray());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForNewVersion(); });
    setTimeout(checkForNewVersion, 3000);
    console.log(LOG, 'loaded', `v${VERSION}`);
}

globalThis.QuickDock = { VERSION, checkForNewVersion, reloadWithFreshFiles, settings, openPanel, closePanel, startPick, endPick, syncTray, releaseAll, scanFloating, buildSelector, runShortcut, computeArcSlots };

if (typeof jQuery === 'function') jQuery(init); else init();
