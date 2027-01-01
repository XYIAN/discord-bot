'use strict';

// ── The year in one card ────────────────────────────────────────────────────
// Who was at the top in a year, what each of them gets to read, and the two pictures as a page that Chrome takes a picture of
// (scripts/make-year-cards.js). Pure: no Discord, no files. The pictures are for a Mac, where there are fonts. The bot uses the counting and
// the words, and draws its own in lib/year-card-draw.js.
//
// The numbers come from two dumps of scripts/achievements-report.js: one with --since the first day of the year, one of everything.
// Badges need the second one: a replay that starts in January gives a badge for work of the year before once more.

const { monthKey } = require('./monthly-award');

const CATEGORIES = [
    { id: 'chat', title: 'Top Chatters' },
    { id: 'badges', title: 'Most Achievements' },
    { id: 'ai', title: 'Most AI Questions' },
];
/** What can be on a member's own card, with the smallest number worth showing. */
const STATS = [
    { id: 'chat', label: 'messages', floor: 10 },
    { id: 'badges', label: 'achievements earned', floor: 3 },
    { id: 'ai', label: 'questions to Arch AI', floor: 3 },
    { id: 'days', label: 'days active', floor: 3 },
    { id: 'bestStreak', label: 'days in a row', floor: 3 },
    { id: 'replies', label: 'replies to others', floor: 5 },
    { id: 'appreciated', label: 'posts with a reaction', floor: 5 },
];
const number = (n) => Number(n).toLocaleString('en-US');
const inYear = (when, year) => monthKey(Date.parse(when)).slice(0, 4) === String(year);

/** Every member's numbers for the year: { [id]: { chat, days, …, badges, ai } }. Ranks are no badges, and #dab-corner stays out of it. */
function numbersOf(yearState, fullState, year) {
    const all = {}, of = (id) => all[id] || (all[id] = { chat: 0, days: 0, bestStreak: 0, replies: 0, appreciated: 0, badges: 0, ai: 0 });
    const users = (state, track) => Object.entries((state.tracks[track] && state.tracks[track].users) || {});
    for (const [id, u] of users(yearState, 'community')) Object.assign(of(id), { chat: u.msgs, days: u.days, bestStreak: u.bestStreak, replies: u.replies, appreciated: u.appreciated });
    for (const [id, u] of users(yearState, 'arch-ai')) of(id).ai = u.aiQuestions;
    for (const track of Object.keys(fullState.tracks)) {
        if (track === 'dab-corner') continue;
        for (const [id, u] of users(fullState, track)) of(id).badges += Object.entries(u.unlocked).filter(([key, when]) => !key.startsWith('tier:') && inYear(when, year)).length;
    }
    return all;
}

/** Highest first. The same number: whoever was here on more days, as for Member of the Month. */
const ranked = (all, id) => Object.entries(all).filter(([, n]) => n[id] > 0).sort(([a, x], [b, y]) => y[id] - x[id] || y.days - x.days || (a < b ? -1 : 1)).map(([member]) => member);

/** The first `most` of a category who may be in it. `who(id)` gives the member, or null for somebody who left or does not take part. */
async function topOf(all, category, who, most = 3) {
    const rows = [];
    for (const id of ranked(all, category)) {
        if (rows.length === most) break;
        const member = await who(id);
        if (member) rows.push({ rank: rows.length + 1, id, name: member.name, number: all[id][category] });
    }
    return rows;
}

/** The three numbers a member stands highest with. None below its floor, so it can be fewer. */
function bestOf(all, id, most = 3) {
    return STATS.filter((s) => all[id][s.id] >= s.floor)
        .map((s, order) => ({ ...s, order, number: all[id][s.id], place: ranked(all, s.id).indexOf(id) }))
        .sort((a, b) => a.place - b.place || a.order - b.order).slice(0, most).map(({ label, number: n }) => ({ label, number: n }));
}

const ONE = { messages: 'message', 'achievements earned': 'achievement earned', 'questions to Arch AI': 'question to Arch AI', 'days active': 'day active', 'replies to others': 'reply to others', 'posts with a reaction': 'post with a reaction' };
/** When fewer than three numbers are above their floor: what fills up the card, if it is not 0. */
const FILL = ['chat', 'days', 'badges', 'ai', 'replies', 'appreciated', 'bestStreak'];
/** What is on a member's card: their best three, or as many as there are. "1 day in a row" is none. */
function shownOf(all, id) {
    const shown = bestOf(all, id);
    for (const stat of FILL) {
        const { label } = STATS.find((s) => s.id === stat), n = all[id][stat];
        if (shown.length < 3 && n >= (stat === 'bestStreak' ? 2 : 1) && !shown.some((s) => s.label === label)) shown.push({ label, number: n });
    }
    return shown.map((s) => (s.number === 1 ? { ...s, label: ONE[s.label] || s.label } : s));
}

/** Messages that count (no bots, no commands), from the number of events: a question and a post with a reaction are an event more each. */
function totalsOf(yearState, events, all) {
    const sum = (id) => Object.values(all).reduce((n, m) => n + m[id], 0);
    return { members: Object.values(all).filter((m) => m.chat > 0).length, messages: events - sum('ai') - sum('appreciated'), achievements: sum('badges'), questions: sum('ai') };
}

// ── The words ───────────────────────────────────────────────────────────────

/** A name in a Discord text: its signs must not make it bold, a link or a tag. */
const plain = (name) => String(name).replace(/([\\*_~`|>[\]()#<@:-])/g, '\\$1');
const dmText = (member, year) => [
    `🎆 **Happy New Year, ${plain(member.name)}!**`,
    `Your ${year} in Arch 2 Addicts: ${member.stats.map((s) => `**${number(s.number)}** ${s.label}`).join(', ')}.`,
    `Thank you for being such a big part of it. Cheers to ${year + 1}! 🥂`,
].join('\n');

// ── The pictures ────────────────────────────────────────────────────────────

const SIZES = { server: { width: 1536, height: 1024 }, member: { width: 1024, height: 1024 } };
/** On a phone a card is about 360 wide. Nothing on it may be smaller than 11 there. */
const LEAST = { server: 42, member: 32 };
const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const face = (url, size) => (url ? `<img class="face" style="width:${size}px;height:${size}px" src="${escape(url)}">` : `<div class="face none" style="width:${size}px;height:${size}px"></div>`);
/** Without a painting: a dark hall with warm light from above, in the same colors. */
const HALL = 'repeating-conic-gradient(from 0deg at 50% -12%,rgba(255,205,96,.11) 0 5deg,transparent 5deg 12deg),radial-gradient(ellipse at 50% 0,#8a4a12,#3c1a3e 48%,#150c2c)';

function page({ width, height }, background, body) {
    return `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:${width}px;height:${height}px;overflow:hidden;position:relative;color:#fff;font-family:"Avenir Next","Montserrat","Helvetica Neue",sans-serif;background:${background ? `url("${background}") center/cover` : HALL}}
h1,h2,.foot{position:absolute;text-align:center;white-space:nowrap;text-shadow:0 3px 14px #000,0 0 4px #000,0 0 2px #000}
h1{line-height:1.1;font-weight:800;color:#ffe08a}
h2{left:0;right:0;top:0;font-size:46px;line-height:54px;font-weight:800;color:#ffe9b8}
.foot{font-weight:600}
.cut{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.face{display:block;border-radius:50%;flex:none;border:5px solid #fff4d0;object-fit:cover}
.none{background:#6b5a86}
.group{position:absolute}
.plaque{position:absolute;color:#241203;border-radius:20px;border:4px solid;box-shadow:0 8px 20px rgba(0,0,0,.5),inset 0 3px 0 rgba(255,255,255,.55)}
.p1{background:linear-gradient(#ffe48c,#f2b233);border-color:#fff0b8}.p2{background:linear-gradient(#eef3fb,#b3c0d8);border-color:#fff}.p3{background:linear-gradient(#f3be8e,#cf8a52);border-color:#ffdcbc}
.pair{display:flex;align-items:center;justify-content:center;gap:24px;height:106px}
.seat{position:relative;flex:none}
.place{position:absolute;right:-14px;bottom:-8px;width:54px;height:54px;border-radius:50%;text-align:center;font-size:46px;line-height:54px;font-weight:800;color:#ffe9b8;background:#2b1540}
.name{font-size:46px;line-height:56px;font-weight:700;text-align:center;padding:0 12px}
.count{font-weight:800}
.stat{text-align:center}.label{line-height:42px;font-weight:700}
</style><body>${body}</body>`;
}

/** Second, first, third from left to right, and the first stands highest: how far each one is down, in steps. */
const PODIUM = [1, 0, 2];

/** The fronts of the steps in the painting of 2026 (inside their gold frames), by place. Another painting needs its own. */
const STEPS = [{ left: 800, top: 628, width: 328, height: 252, floor: 588 }, { left: 462, top: 690, width: 300, height: 190, floor: 654 }, { left: 1168, top: 732, width: 310, height: 148, floor: 696 }];

/** On the painting: the first category stands on its podium, the other two are lists in the sky. Its figure fills x 0 to 440. */
function paintedCard({ year, categories: [first, ...others], totals }, background, faces) {
    const lists = others.map((c, i) => `<div style="position:absolute;left:${480 + i * 546}px;top:108px;width:482px"><h2 style="position:static">${escape(c.title)}</h2>${c.rows.map((r) => `<div class="line"><b>${r.rank}</b>${face(faces[r.id], 70)}<span class="cut">${escape(r.name)}</span><b>${number(r.number)}</b></div>`).join('')}</div>`).join('');
    const podium = first.rows.map((r) => {
        const s = STEPS[r.rank - 1], top = r.rank === 1;
        return `<div class="seat" style="position:absolute;left:${s.left + s.width / 2 - 60}px;top:${s.floor - 122}px">${face(faces[r.id], 120)}<div class="place">${r.rank}</div></div>
<div class="front" style="left:${s.left}px;top:${s.top}px;width:${s.width}px;height:${s.height}px"><div class="cut" style="max-width:100%;font-size:${top ? 54 : 48}px;line-height:${top ? 68 : 60}px;font-weight:700">${escape(r.name)}</div><div class="count" style="font-size:${Math.min(top ? 92 : 72, Math.floor(460 / number(r.number).length))}px;line-height:${top ? 100 : 76}px">${number(r.number)}</div>${top ? '<div style="font-size:42px;line-height:50px;font-weight:600">messages</div>' : ''}</div>`;
    }).join('');
    const line = `${number(totals.members)} members · ${number(totals.messages)} messages · ${number(totals.achievements)} achievements · ${number(totals.questions)} AI questions`;     // too long: without the questions
    return page(SIZES.server, background, `<style>
.line{display:flex;align-items:center;gap:16px;height:80px;font-size:46px;line-height:58px;font-weight:600}.line .cut{flex:1;min-width:0}.line b{color:#ffe08a;font-weight:800}
.front{position:absolute;display:flex;flex-direction:column;align-items:center;justify-content:center}.front .count{color:#ffe08a}</style>
<h1 style="top:14px;left:476px;width:1040px;font-size:76px">Arch 2 Addicts · ${year}</h1>${lists}
<h2 style="left:800px;right:408px;top:404px">${escape(first.title)}</h2>${podium}
<div style="position:absolute;left:0;right:0;bottom:0;height:78px;background:linear-gradient(transparent,rgba(4,6,20,.82) 30%)"></div>
<div class="foot" style="left:0;right:0;bottom:8px;font-size:42px;line-height:54px">${line.length > 68 ? line.replace(/ · [^·]*$/, '') : line}</div>`);
}

function serverCard(top, { background, faces = {} } = {}) {
    if (background) return paintedCard(top, background, faces);
    const { year, categories, totals } = top, left = 48, wide = SIZES.server.width - 2 * left, high = 258, gap = 14, each = Math.floor((wide - 2 * gap) / 3);
    const plaque = (r) => `<div class="plaque p${r.rank}" style="left:${PODIUM.indexOf(r.rank - 1) * (each + gap)}px;top:${56 + (r.rank - 1) * 17}px;bottom:0;width:${each}px"><div class="pair"><div class="seat">${face(faces[r.id], 98)}<div class="place">${r.rank}</div></div><div class="count" style="font-size:${number(r.number).length > 5 ? 46 : 62}px">${number(r.number)}</div></div><div class="name cut">${escape(r.name)}</div></div>`;
    const groups = categories.map((c, i) => `<div class="group" style="left:${left}px;top:${108 + i * (high + 8)}px;width:${wide}px;height:${high}px"><h2>${escape(c.title)}</h2>${c.rows.map(plaque).join('')}</div>`).join('');
    return page(SIZES.server, null, `<h1 style="top:14px;left:${left}px;width:${wide}px;font-size:82px">Arch 2 Addicts · ${year}</h1>${groups}
<div class="foot" style="top:910px;left:${left}px;width:${wide}px;font-size:46px;line-height:52px">${number(totals.members)} members · ${number(totals.messages)} messages<br>${number(totals.achievements)} achievements · ${number(totals.questions)} AI questions</div>`);
}

/** Everything inside the frame that fills the upper half of the painting. Their best number is in the middle. */
function memberCard({ year, member }, { background, faces = {} } = {}) {
    const n = member.stats.length, wide = 300, left = (SIZES.member.width - n * wide) / 2, order = n === 3 ? PODIUM : member.stats.map((_, i) => i);
    const stats = order.map((which, i) => {
        const s = member.stats[which];
        return `<div class="stat" style="position:absolute;left:${left + i * wide}px;top:318px;width:${wide}px;height:192px;padding:0 10px;${i ? 'border-left:3px solid rgba(255,208,110,.5)' : ''}"><div class="count" style="color:#ffe08a;font-size:${Math.min(96, Math.floor(430 / number(s.number).length))}px;line-height:106px">${number(s.number)}</div><div class="label" style="font-size:36px">${escape(s.label)}</div></div>`;
    }).join('');
    return page(SIZES.member, background, `<h1 style="top:64px;left:0;right:0;font-size:58px">Your ${year} in Arch 2 Addicts</h1>
<div style="position:absolute;left:70px;right:70px;top:144px;height:156px;display:flex;align-items:center;justify-content:center;gap:28px">${face(faces[member.id], 150)}<div class="cut" style="min-width:0;font-size:80px;line-height:106px;font-weight:800">${escape(member.name)}</div></div>
${stats}<div class="foot" style="top:584px;left:48px;text-align:left;font-size:44px;line-height:54px">Thank you, and a<br>happy ${year + 1}!</div>`);
}

module.exports = { CATEGORIES, STATS, SIZES, LEAST, numbersOf, ranked, topOf, bestOf, shownOf, totalsOf, plain, dmText, serverCard, memberCard };
