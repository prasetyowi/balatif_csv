"use strict";
/**
 * Server Time & NTP (+07:00 WIB) Utility
 * Ensures all timestamps follow Jakarta/Malang (+07:00) server clock consistency.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.nowWibDate = nowWibDate;
exports.formatWibTimestamp = formatWibTimestamp;
exports.formatWibIso = formatWibIso;
exports.formatWibDateOnly = formatWibDateOnly;
exports.toDateOnlyStr = toDateOnlyStr;
exports.diffMinutes = diffMinutes;
exports.parseTimestamp = parseTimestamp;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
function nowWibDate() {
    return new Date();
}
/**
 * Formats a Date into ISO-like WIB timestamp string 'YYYY-MM-DD HH:mm:ss.SSS'
 * compatible with both SQL Server DATETIME2(3) and SQLite TEXT comparisons.
 */
function formatWibTimestamp(date = new Date()) {
    const wib = new Date(date.getTime() + WIB_OFFSET_MS);
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    const y = wib.getUTCFullYear();
    const m = pad(wib.getUTCMonth() + 1);
    const d = pad(wib.getUTCDate());
    const hh = pad(wib.getUTCHours());
    const mm = pad(wib.getUTCMinutes());
    const ss = pad(wib.getUTCSeconds());
    const ms = pad(wib.getUTCMilliseconds(), 3);
    return `${y}-${m}-${d} ${hh}:${mm}:${ss}.${ms}`;
}
function formatWibIso(date = new Date()) {
    return formatWibTimestamp(date).replace(' ', 'T') + '+07:00';
}
function formatWibDateOnly(date = new Date()) {
    return formatWibTimestamp(date).slice(0, 10);
}
/**
 * Normalizes a DB DATE / DATETIME2 value (either Date object from mssql or string from sqlite)
 * into 'YYYY-MM-DD'.
 */
function toDateOnlyStr(value) {
    if (value instanceof Date) {
        return value.toISOString().slice(0, 10);
    }
    return String(value).slice(0, 10);
}
/**
 * Computes waiting time in minutes between two timestamps.
 */
function diffMinutes(startIso, endIso) {
    const s = typeof startIso === 'string' ? parseTimestamp(startIso) : startIso;
    const e = typeof endIso === 'string' ? parseTimestamp(endIso) : endIso;
    return Math.round(((e.getTime() - s.getTime()) / 60000) * 100) / 100;
}
function parseTimestamp(value) {
    // All naive DB/WIB strings ('YYYY-MM-DD HH:mm:ss.SSS') and mssql Date values
    // carry WIB (+07:00) wall-clock digits stored as UTC epoch in Node.
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)) {
        return new Date(value.replace(' ', 'T') + 'Z');
    }
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2}:?\d{2}$/.test(value)) {
        const parsed = new Date(value);
        return new Date(parsed.getTime() + WIB_OFFSET_MS);
    }
    return new Date(value);
}
