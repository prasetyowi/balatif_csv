import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Layers,
  SearchCheck,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch, apiFetchBlobUrl } from '../../lib/api';

interface BpomRecord {
  lab_results_id: string;
  mode: 'SERAGAM' | 'INTERNAL';
  format_version: 'FORMAT_BARU' | 'ARSIP_LAMA';
  match_status: string;
  release_status?: string;
  approval_signoff?: {
    release_status: string;
    reviewed_by_name: string | null;
    reviewed_at: string | null;
    released_by_name: string | null;
    released_at: string | null;
    rejection_note: string | null;
  };
  upstream_qc: {
    sample_name: string;
    product_name: string;
    batch_no: string;
    shift: string;
    volume_ml: number | null;
    test_type: string;
    sampled_by_name: string;
    sampled_at: string | null;
    production_batch: any | null;
  };
  buffer: {
    waiting_time_minutes: number | null;
  };
  downstream_lab: {
    machine_code: string;
    machine_name: string;
    machine_category: string;
    analyst_name: string;
    analyzed_at: string;
    calibration_status_on_test_date: string;
    calibration_certificate_no: string | null;
    calibration_valid_until: string | null;
    sha256_checksum: string;
    pdf_original_filename: string;
    pdf_url: string;
  };
  internal_details?: {
    generation_tag: string;
    result_id: string | null;
    vial_no: string | null;
    injection_no: string | null;
    injection_volume: number | null;
    run_time_min: number | null;
    ingested_at: string;
  };
}

export const BpomAuditPage: React.FC<{ initialFormat?: 'FORMAT_BARU' | 'ARSIP_LAMA' | 'ALL' }> = ({
  initialFormat = 'FORMAT_BARU',
}) => {
  const [q, setQ] = useState('');
  const [shift, setShift] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [formatVersion, setFormatVersion] = useState<'FORMAT_BARU' | 'ARSIP_LAMA' | 'ALL'>(
    initialFormat
  );
  const [mode, setMode] = useState<'SERAGAM' | 'INTERNAL'>('SERAGAM');
  const [records, setRecords] = useState<BpomRecord[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfTitle, setPdfTitle] = useState('');

  useEffect(() => {
    setFormatVersion(initialFormat);
  }, [initialFormat]);

  const runSearch = async () => {
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams();
      if (q) p.set('q', q);
      if (shift) p.set('shift', shift);
      if (dateFrom) p.set('date_from', dateFrom);
      if (dateTo) p.set('date_to', dateTo);
      p.set('format_version', formatVersion);
      p.set('mode', mode);
      const res = await apiFetch<{ data: BpomRecord[] }>(`/api/audit/bpom-search?${p.toString()}`);
      setRecords(res.data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runSearch();
  }, [mode, formatVersion]);

  const openPdf = async (rec: BpomRecord) => {
    setError('');
    try {
      const url = await apiFetchBlobUrl(rec.downstream_lab.pdf_url);
      setPdfTitle(
        `${rec.upstream_qc.sample_name} (${rec.downstream_lab.machine_code}) — SHA-256: ${rec.downstream_lab.sha256_checksum.slice(0, 16)}...`
      );
      setPdfBlobUrl(url);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <SearchCheck className="w-5 h-5 text-blue-700" />
            Pencarian Audit BPOM — 1-Klik Single Audit View
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Penelusuran end-to-end Hulu (Produksi & Sampling QC) → Buffer → Hilir (Instrumen Lab,
            Kalibrasi & PDF Asli).
          </p>
        </div>

        {/* Toggle Mode Seragam BPOM vs Detail Internal */}
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
          <button
            type="button"
            onClick={() => setMode('SERAGAM')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
              mode === 'SERAGAM'
                ? 'bg-blue-700 text-white shadow'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Mode Seragam BPOM
          </button>
          <button
            type="button"
            onClick={() => setMode('INTERNAL')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
              mode === 'INTERNAL'
                ? 'bg-slate-900 text-white shadow'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Mode Detail Internal
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs shadow-sm">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && runSearch()}
          placeholder="Nama Obat, No. Batch, Sample, Analis, Alat..."
          className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300"
        />
        <select
          value={shift}
          onChange={(e) => setShift(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-300"
        >
          <option value="">Semua Shift</option>
          <option value="SHIFT_1">Shift 1</option>
          <option value="SHIFT_2">Shift 2</option>
          <option value="SHIFT_3">Shift 3</option>
        </select>
        <select
          value={formatVersion}
          onChange={(e) => setFormatVersion(e.target.value as any)}
          className="px-3 py-2 rounded-lg border border-slate-300 font-semibold"
        >
          <option value="FORMAT_BARU">Format Baru — Aktif</option>
          <option value="ARSIP_LAMA">Arsip Format Lama</option>
          <option value="ALL">Semua Sumber Data</option>
        </select>
        <div className="flex gap-1.5">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-1/2 px-2 py-2 rounded-lg border border-slate-300"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-1/2 px-2 py-2 rounded-lg border border-slate-300"
          />
        </div>
        <button
          type="button"
          onClick={runSearch}
          disabled={loading}
          className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold"
        >
          {loading ? 'Mencari...' : '1-Klik Cari Audit'}
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Single Audit View Cards */}
      <div className="space-y-4">
        {records.map((rec) => (
          <div
            key={rec.lab_results_id}
            className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
          >
            <div className="px-5 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-3">
                <span className="font-mono font-bold text-sm text-blue-300">
                  {rec.upstream_qc.sample_name}
                </span>
                <span className="px-2 py-0.5 rounded bg-white/10">
                  Batch: <strong>{rec.upstream_qc.batch_no}</strong>
                </span>
                <span className="text-slate-300">{rec.upstream_qc.product_name}</span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-2 py-0.5 rounded-full font-semibold ${
                    rec.format_version === 'ARSIP_LAMA'
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'bg-blue-500/20 text-blue-200'
                  }`}
                >
                  {rec.format_version}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full font-semibold ${
                    rec.match_status === 'MATCHED'
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : rec.match_status === 'RECONCILED'
                      ? 'bg-sky-500/20 text-sky-200'
                      : 'bg-red-500/20 text-red-200'
                  }`}
                >
                  {rec.match_status}
                </span>
                {rec.approval_signoff && (
                  <span
                    className={`px-2 py-0.5 rounded-full font-semibold ${
                      rec.approval_signoff.release_status === 'RELEASED'
                        ? 'bg-emerald-500/30 text-emerald-100'
                        : rec.approval_signoff.release_status === 'REJECTED'
                        ? 'bg-red-500/30 text-red-100'
                        : 'bg-amber-500/30 text-amber-100'
                    }`}
                  >
                    Rilis: {rec.approval_signoff.release_status}
                  </span>
                )}
              </div>
            </div>

            <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
              {/* Hulu */}
              <div className="lg:col-span-4 bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-1.5">
                <div className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                  1. Hulu (Produksi & Sampling QC)
                </div>
                <div>
                  Pengambil Sampel: <strong>{rec.upstream_qc.sampled_by_name}</strong>
                </div>
                <div>
                  Waktu Sampling:{' '}
                  <span className="tabular-nums font-medium">
                    {rec.upstream_qc.sampled_at || '-'}
                  </span>
                </div>
                <div>
                  Shift / Jenis: {rec.upstream_qc.shift} • {rec.upstream_qc.test_type} (
                  {rec.upstream_qc.volume_ml ?? '-'} mL)
                </div>
                {rec.upstream_qc.production_batch ? (
                  <div className="mt-2 pt-2 border-t border-slate-200 text-[11px] text-slate-700">
                    <div>
                      Mesin Produksi: <strong>{rec.upstream_qc.production_batch.prod_machine_code}</strong>
                    </div>
                    <div>
                      Mass Balance: Good{' '}
                      {Number(rec.upstream_qc.production_batch.good_tablets).toLocaleString()} tab |
                      Variance:{' '}
                      <strong>{rec.upstream_qc.production_batch.variance_tablets}</strong> (
                      {rec.upstream_qc.production_batch.approval_status})
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400">
                    Belum ada catatan batch produksi terhubung
                  </div>
                )}
              </div>

              {/* Buffer */}
              <div className="lg:col-span-3 bg-blue-50/60 rounded-xl p-3.5 border border-blue-200 flex flex-col justify-center items-center text-center">
                <Clock className="w-5 h-5 text-blue-700 mb-1" />
                <div className="text-[11px] font-bold text-blue-900 uppercase">
                  2. Antrean Buffer
                </div>
                <div className="text-xl font-bold text-blue-800 tabular-nums mt-1">
                  {rec.buffer.waiting_time_minutes !== null
                    ? `${rec.buffer.waiting_time_minutes} mnt`
                    : '-'}
                </div>
                <div className="text-[11px] text-blue-700 mt-0.5">
                  Selisih Sampling → Analisis Lab
                </div>
              </div>

              {/* Hilir */}
              <div className="lg:col-span-5 bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-1.5">
                <div className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                  3. Hilir (Instrumen Lab, Kalibrasi & PDF Read-Only)
                </div>
                <div>
                  Instrumen: <strong>{rec.downstream_lab.machine_code}</strong> (
                  {rec.downstream_lab.machine_name})
                </div>
                <div>
                  Analis Personal: <strong>{rec.downstream_lab.analyst_name}</strong> • Waktu:{' '}
                  <span className="tabular-nums">{rec.downstream_lab.analyzed_at}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  Status Kalibrasi pada Tanggal Uji:
                  {rec.downstream_lab.calibration_status_on_test_date === 'VALID_ON_TEST_DATE' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                      <CheckCircle2 className="w-3 h-3" /> VALID (
                      {rec.downstream_lab.calibration_certificate_no})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-bold">
                      <AlertCircle className="w-3 h-3" />{' '}
                      {rec.downstream_lab.calibration_status_on_test_date}
                    </span>
                  )}
                </div>
                <div className="font-mono text-[10px] text-slate-500 break-all">
                  SHA-256: {rec.downstream_lab.sha256_checksum}
                </div>

                {rec.approval_signoff && (
                  <div className="mt-2 pt-2 border-t border-slate-200 text-[11px] space-y-0.5 text-slate-700">
                    <div>
                      Diperiksa Oleh (Spv):{' '}
                      <strong>{rec.approval_signoff.reviewed_by_name || 'Menunggu Review'}</strong>
                      {rec.approval_signoff.reviewed_at && (
                        <span className="text-slate-500"> ({rec.approval_signoff.reviewed_at})</span>
                      )}
                    </div>
                    <div>
                      Disetujui / Dirilis Oleh (PM):{' '}
                      <strong>{rec.approval_signoff.released_by_name || 'Menunggu Release'}</strong>
                      {rec.approval_signoff.released_at && (
                        <span className="text-slate-500"> ({rec.approval_signoff.released_at})</span>
                      )}
                    </div>
                  </div>
                )}

                {mode === 'INTERNAL' && rec.internal_details && (
                  <div className="mt-2 pt-2 border-t border-slate-200 grid grid-cols-2 gap-1 text-[11px] text-slate-700">
                    <div>Generasi: {rec.internal_details.generation_tag}</div>
                    <div>Result ID: {rec.internal_details.result_id || '-'}</div>
                    <div>Vial No: {rec.internal_details.vial_no || '-'}</div>
                    <div>Injection No: {rec.internal_details.injection_no || '-'}</div>
                    <div>Inj. Vol: {rec.internal_details.injection_volume ?? '-'} µL</div>
                    <div>Run Time: {rec.internal_details.run_time_min ?? '-'} min</div>
                  </div>
                )}

                {rec.format_version === 'FORMAT_BARU' && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => openPdf(rec)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Buka Laporan PDF Asli (Read-Only)
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}

        {records.length === 0 && !loading && (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            Tidak ada data audit BPOM yang cocok dengan filter Anda.
          </div>
        )}
      </div>

      {pdfBlobUrl && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="text-sm font-bold text-slate-900">{pdfTitle}</div>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(pdfBlobUrl);
                  setPdfBlobUrl(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <iframe src={pdfBlobUrl} title={pdfTitle} className="flex-1 w-full border-0" />
          </div>
        </div>
      )}
    </div>
  );
};
