"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeSampleToken = normalizeSampleToken;
exports.findNearQcSampleMatches = findNearQcSampleMatches;
exports.buildUnmatchedDiagnosticMessage = buildUnmatchedDiagnosticMessage;
function normalizeSampleToken(value) {
    return value
        .replace(/\s*\([^)]*\)\s*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
function findNearQcSampleMatches(allQcSamples, parsedSampleName, limit = 3) {
    const rawLower = parsedSampleName.trim().toLowerCase();
    const strippedLower = normalizeSampleToken(parsedSampleName).toLowerCase();
    const baseToken = strippedLower.split(/[\s_/()-]+/).find((t) => t.length >= 3) || strippedLower;
    const scored = [];
    for (const row of allQcSamples) {
        const qcLower = String(row.sample_name || '').trim().toLowerCase();
        const qcStripped = normalizeSampleToken(row.sample_name || '').toLowerCase();
        if (!qcLower)
            continue;
        let score = 0;
        if (qcLower === strippedLower || qcStripped === strippedLower) {
            score = 100;
        }
        else if (rawLower.includes(qcLower) || qcLower.includes(strippedLower)) {
            score = 80;
        }
        else if (baseToken.length >= 3 && (qcLower.includes(baseToken) || rawLower.includes(qcStripped))) {
            score = 50;
        }
        if (score > 0) {
            scored.push({ row, score });
        }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => s.row);
}
function buildUnmatchedDiagnosticMessage(input) {
    const parts = [];
    if (input.nearMatches.length > 0) {
        const candidateSummary = input.nearMatches
            .map((c) => `'${c.sample_name}' (Status: ${c.status}, Produk: ${c.product_name}, Batch: ${c.batch_no})`)
            .join('; ');
        parts.push(`Sample Name tidak cocok: PDF terbaca '${input.parsedSampleName}', tidak ditemukan yang persis di qc_samples. Kandidat mirip di Antrean QC: ${candidateSummary}.`);
    }
    else {
        parts.push(`Sample Name tidak cocok: PDF terbaca '${input.parsedSampleName}', belum ada sample_name yang persis di tabel Antrean QC (qc_samples).`);
    }
    if (input.machineCode) {
        parts.push(`Mesin '${input.machineCode}' cocok di Master Mesin.`);
    }
    const cleanAnalyst = String(input.analystName || '').trim();
    if (cleanAnalyst && cleanAnalyst.toLowerCase() !== 'unknown analyst' && !input.analystUserId) {
        parts.push(`Analis PDF '${cleanAnalyst}' belum terdaftar/cocok di Master User.`);
    }
    return parts.join(' ');
}
