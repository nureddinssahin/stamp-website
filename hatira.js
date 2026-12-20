'use strict';
// Biten haftanın hatırası (018) ve altın günler: Bugün'deki küçük kart, Geçmiş'teki satır, paylaşılan görselin içeriği.
const WEEK_COLORS = ['mavi', 'pembe', 'yesil', 'mor', 'turuncu', 'turkuaz', 'mor']; // Pazar'dan başlar, altın olmayan günün hayvanı
const memories = {}; // oda ve gün → get_week cevabı, null: yok

function renderMemory() {
  const id = code, { today } = state, key = `${id} ${today}`;
  if (memories[key] === undefined) {
    memories[key] = null;
    rpc('get_week', { p_code: id }).then((found) => {
      memories[key] = found;
      if (id === code && state?.me) renderMemory();
    }, (e) => { if (e.lost) delete memories[key]; }); // sunucuda 018 yoksa kart hiç çıkmaz
  }
  const week = memories[key], gold = goldToday(state) && localStorage.getItem('su_altin_' + id) !== today;
  const fresh = week && localStorage.getItem('su_hatira_' + id) !== week.week; // haftada bir kez sunulur
  $('week-open').hidden = !week;
  if (week) $('week-range').textContent = weekRange(week.week);
  $('week-open').onclick = () => openWeek(week);
  $('memory').hidden = !gold && !fresh;
  if ($('memory').hidden) return;
  $('memory-text').textContent = gold ? 'Altın gününüzü paylaş' : 'Haftanızın hatırası hazır';
  const dow = dowOf(gold ? today : week.best);
  $('memory-art').dataset.color = WEEK_COLORS[dow];
  $('memory-art').replaceChildren(badge(dow, gold || week.gold.includes(week.best) ? 'gold' : 'on'));
  const close = () => {
    localStorage.setItem((gold ? 'su_altin_' : 'su_hatira_') + id, gold ? today : week.week);
    renderMemory();
  };
  $('memory-close').onclick = close;
  $('memory-open').onclick = () => {
    if (gold) return openGold({ day: today, members: state.members });
    openWeek(week);
    close(); // Geçmiş'te durur
  };
}

function weekRange(monday) {
  const sunday = addDays(monday, 6);
  return `${dateText(monday, monday.slice(5, 7) === sunday.slice(5, 7) ? { day: 'numeric' } : { day: 'numeric', month: 'long' })} – ${dateText(sunday, { day: 'numeric', month: 'long' })}`;
}

// Sıfır olan ve bilinmeyen (null) sayılar yazılmaz
function weekLines({ gold, nudges, hearts, best }) {
  return [['altin', gold.length && `${gold.length} altın gün`], ['durtme', nudges && `${nudges} dürtme işe yaradı`],
    ['kalp', hearts && `${hearts} kalp gönderildi`], ['gun', `En canlı gün ${dateText(best, { weekday: 'long' })}`]].filter(([, text]) => text);
}

function openWeek(week) {
  openPoster({ title: 'Geçen haftanız', heading: ['Bu hafta', 'bizim odada'], sub: weekRange(week.week), lines: weekLines(week), stat: 'hatira_paylas',
    animals: week.days.map((day) => ({ dow: dowOf(day), gold: week.gold.includes(day), color: WEEK_COLORS[dowOf(day)] })) });
}

// Altın günde biten ortak seri. Son 30 günden eskisi bilinmez: seri oraya dayanıyorsa eksik sayı yazılmaz.
function goldRun(day, days, today, streak) {
  if (day === today) return streak;
  const golds = days.filter((d) => d.gold).map((d) => d.day);
  let n = 0;
  while (golds.includes(addDays(day, -n))) n++;
  return days.length >= 30 && days.at(-1).day >= addDays(day, 1 - n) ? 0 : n;
}

function openGold({ day, members }) {
  const dow = dowOf(day), run = goldRun(day, state.days, state.today, state.streak), now = day === state.today;
  openPoster({ title: 'Altın gününüz', heading: [now ? 'Bugün hepimiz' : 'Hep birlikte', 'başardık!'], sub: dateText(day, { day: 'numeric', month: 'long', weekday: 'long' }),
    pill: `Altın ${ANIMALS[dow].name} Günü`, note: run > 1 ? `Ortak serimiz ${run} gün` : '', stat: 'altin_paylas',
    animals: members.filter((m) => m.total >= m.goal).slice(0, 3).map(() => ({ dow, gold: true })) });
}
