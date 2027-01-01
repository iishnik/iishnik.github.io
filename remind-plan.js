// Когда напоминать о сохранённом событии. Один расчёт на двоих: письма (worker/reminders.js) и подпись в кабинете (public/my.js).
export const SHARDS = 32;                                 // справка о событиях разложена по файлам /search/ev/<номер % SHARDS>.json
const HOUR = 3600e3, DAY = 24 * HOUR, BALI = 8 * HOUR;
export const QUIET_FROM = 23, QUIET_TO = 8;              // ночью не пишем
const EVENING = 20;                                      // письмо «за день», попавшее на ночь, уходит вечером накануне, в 20:00
const ODD_HOUR = 5;                                      // начало с 00:00 до 04:59 в выгрузке чаще ошибка: пишем только накануне и без часа
const NO_TIME_HOUR = 18;                                 // время неизвестно: письмо накануне в 18:00

const at = (date, h) => Date.parse(`${date}T${String(h).padStart(2, "0")}:00:00+08:00`);
export const baliHour = (ms) => new Date(ms + BALI).getUTCHours();
export const baliDate = (ms) => new Date(ms + BALI).toISOString().slice(0, 10);
export const exactTime = (e) => (e.time && !e.approx && Number(e.time.slice(0, 2)) >= ODD_HOUR ? e.time : "");

/** e: {date, time, approx}. Начало известно → за сутки и за 3 часа, иначе только накануне: [{kind, at}]. */
export function plan(e) {
  const time = exactTime(e);
  if (!time) return [{ kind: "day", at: at(baliDate(at(e.date, 0) - DAY), NO_TIME_HOUR) }];
  const start = Date.parse(`${e.date}T${time}:00+08:00`), day = start - DAY, h = baliHour(day), h3 = start - 3 * HOUR;
  const out = [{ kind: "day", at: h >= QUIET_FROM || h < QUIET_TO ? at(baliDate(day), EVENING) : day }];
  if (baliHour(h3) >= QUIET_TO - 1 && baliHour(h3) < QUIET_FROM) out.push({ kind: "h3", at: h3 });   // в 7 утра ещё можно, ночью нет
  return out;
}
