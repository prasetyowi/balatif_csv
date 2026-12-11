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
import { MultiSelect } from '../../components/MultiSelect';
import { formatDateTime } from '../../lib/datetime';

const MATCH_STATUS_OPTIONS = [
  { value: 'MATCHED', label: 'MATCHED' },
  { value: 'UNMATCHED', label: 'UNMATCHED' },
  { value: 'RECONCILED', label: 'RECONCILED' },
];

const RELEASE_STATUS_OPTIONS = [
  { value: 'PENDING_SPV', label: 'PENDING_SPV' },
  { value: 'PENDING_PM', label: 'PENDING_PM' },
  { value: 'RELEASED', label: 'RELEASED' },
  { value: 'REJECTED', label: 'REJECTED' },
  { value: 'OOS', label: 'OOS' },
  { value: 'SUPERSEDED', label: 'SUPERSEDED' },
];
import { SearchableSelect } from '../../components/SearchableSelect';

interface BpomRecord {
  lab_results_id: string;
  mode: 'SERAGAM' | 'INTERNAL';
  format_version: 'FORMAT_BARU' | 'ARSIP_LAMA';
  match_status: string;
  release_status?: string;
  retest_of_lab_result_id?: string | null;
  superseded_by_id?: string | null;
  test_attempt_no?: number;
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
    priority?: 'NORMAL' | 'URGENT';
    volume_ml: number | null;
    test_type: string;
    sampled_by_name: string;
    sampled_at: string | null;
    started_at?: string | null;
    completed_at?: string | null;
    production_batch: any | null;
  };
  buffer: {
    waiting_time_minutes: number | null;
  };
  downstream_lab: {
    machine_code: string;
    machine_name: string;
    machine_category: string;
    brand_model?: string;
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
  const [productName, setProductName] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [machineCode, setMachineCode] = useState('');
  const [machines, setMachines] = useState<Array<{ mst_machines_id: string; machine_code: string; machine_name: string }>>([]);
  const [shift, setShift] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [matchStatuses, setMatchStatuses] = useState<string[]>([]);
  const [releaseStatuses, setReleaseStatuses] = useState<string[]>([]);
  const [formatVersion, setFormatVersion] = useState<'FORMAT_BARU' | 'ARSIP_LAMA' | 'ALL'>(
    initialFormat
  );
  const [mode, setMode] = useState<'SERAGAM' | 'INTERNAL'>('SERAGAM');
  const [records, setRecords] = useState<BpomRecord[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [sortBy, setSortBy] = useState('analyzed_at');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfTitle, setPdfTitle] = useState('');
  const [attachmentFilename, setAttachmentFilename] = useState('');

  useEffect(() => {
    setFormatVersion(initialFormat);
  }, [initialFormat]);

  useEffect(() => {
    apiFetch<{ data: Array<{ mst_machines_id: string; machine_code: string; machine_name: string }> }>(
      '/api/machines?area=LAB&limit=10'
    )
      .then((res) => setMachines(res.data))
      .catch(() => {});
  }, []);

  const runSearch = async (
    nextPage = page,
    override?: {
      q?: string;
      productName?: string;
      batchNo?: string;
      machineCode?: string;
      shift?: string;
      dateFrom?: string;
      dateTo?: string;
      matchStatuses?: string[];
      releaseStatuses?: string[];
      sortBy?: string;
      sortDir?: 'ASC' | 'DESC';
    }
  ) => {
    setLoading(true);
    setError('');
    try {
      const qVal = override?.q ?? q;
      const prodVal = override?.productName ?? productName;
      const batchVal = override?.batchNo ?? batchNo;
      const machVal = override?.machineCode ?? machineCode;
      const shiftVal = override?.shift ?? shift;
      const dFrom = override?.dateFrom ?? dateFrom;
      const dTo = override?.dateTo ?? dateTo;
      const mStatuses = override?.matchStatuses ?? matchStatuses;
      const rStatuses = override?.releaseStatuses ?? releaseStatuses;
      const sBy = override?.sortBy ?? sortBy;
      const sDir = override?.sortDir ?? sortDir;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (qVal.trim()) p.set('q', qVal.trim());
      if (prodVal.trim()) p.set('product_name', prodVal.trim());
      if (batchVal.trim()) p.set('batch_no', batchVal.trim());
      if (machVal) p.set('machine_code', machVal);
      if (shiftVal) p.set('shift', shiftVal);
      if (dFrom) p.set('date_from', dFrom);
      if (dTo) p.set('date_to', dTo);
      if (mStatuses.length > 0) p.set('match_status', mStatuses.join(','));
      if (rStatuses.length > 0) p.set('release_status', rStatuses.join(','));
      p.set('format_version', formatVersion);
      p.set('mode', mode);
      const res = await apiFetch<{
        data: BpomRecord[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/audit/bpom-search?${p.toString()}`);
      setRecords(res.data);
      setTotalRecords(Number(res.total ?? res.data.length));
      setPage(Number(res.page ?? nextPage));
      setTotalPages(Number(res.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runSearch(1);
  }, [mode, formatVersion]);

  const openPdf = async (rec: BpomRecord) => {
    setError('');
    try {
      const url = await apiFetchBlobUrl(rec.downstream_lab.pdf_url);
      setPdfTitle(
        `${rec.upstream_qc.sample_name} (${rec.downstream_lab.machine_code}) — SHA-256: ${rec.downstream_lab.sha256_checksum.slice(0, 16)}...`
      );
      setAttachmentFilename(rec.downstream_lab.pdf_original_filename || 'lampiran');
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
            className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
              mode === 'SERAGAM'
                ? 'bg-blue-600 text-white'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Mode Seragam BPOM
          </button>
          <button
            type="button"
            onClick={() => setMode('INTERNAL')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
              mode === 'INTERNAL'
                ? 'bg-gray-900 text-white'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Mode Detail Internal
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runSearch(1);
        }}
        className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs shadow-sm"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Kata kunci tepat (Sample, Analis, Alat...)"
            className="px-3 py-2 rounded-lg border border-slate-300"
          />
          <input
            value={productName}
            onChange={(e) => setProductName(e.target.value)}
            placeholder="Filter Nama Obat..."
            className="px-3 py-2 rounded-lg border border-slate-300"
          />
          <input
            value={batchNo}
            onChange={(e) => setBatchNo(e.target.value)}
            placeholder="Filter No. Batch..."
            className="px-3 py-2 rounded-lg border border-slate-300 uppercase"
          />
          <SearchableSelect
            value={machineCode}
            emptyOption={{ value: '', label: 'Semua Unit Instrumen' }}
            searchPlaceholder="Cari kode / nama alat..."
            options={machines.map((m) => ({
              value: m.machine_code,
              label: `${m.machine_code} — ${m.machine_name}`,
            }))}
            onSearch={async (sq) => {
              const res = await apiFetch<{
                data: Array<{ mst_machines_id: string; machine_code: string; machine_name: string }>;
              }>(`/api/machines?area=LAB&limit=10&search=${encodeURIComponent(sq)}`);
              return res.data.map((m) => ({
                value: m.machine_code,
                label: `${m.machine_code} — ${m.machine_name}`,
              }));
            }}
            onChange={setMachineCode}
          />
          <SearchableSelect
            value={shift}
            emptyOption={{ value: '', label: 'Semua Shift' }}
            options={[
              { value: 'SHIFT_1', label: 'Shift 1' },
              { value: 'SHIFT_2', label: 'Shift 2' },
              { value: 'SHIFT_3', label: 'Shift 3' },
            ]}
            onChange={setShift}
          />
          <SearchableSelect
            value={formatVersion}
            options={[
              { value: 'FORMAT_BARU', label: 'Format Baru — Aktif' },
              { value: 'ARSIP_LAMA', label: 'Arsip Format Lama' },
              { value: 'ALL', label: 'Semua Sumber Data' },
            ]}
            onChange={(val) => setFormatVersion(val as any)}
            triggerClassName="font-semibold"
          />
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
          <div className="flex gap-1.5">
            <div className="flex-1">
              <SearchableSelect
                value={sortBy}
                options={[
                  { value: 'analyzed_at', label: 'Urut: Tgl Analisis' },
                  { value: 'sampled_at', label: 'Urut: sampled_at' },
                  { value: 'sample_name', label: 'Urut: Sample Name' },
                  { value: 'batch_no', label: 'Urut: Batch No' },
                  { value: 'product_name', label: 'Urut: Nama Obat' },
                  { value: 'machine_code', label: 'Urut: Alat' },
                ]}
                onChange={setSortBy}
              />
            </div>
            <div className="w-24">
              <SearchableSelect
                value={sortDir}
                options={[
                  { value: 'DESC', label: 'DESC' },
                  { value: 'ASC', label: 'ASC' },
                ]}
                onChange={(v) => setSortDir(v as 'ASC' | 'DESC')}
              />
            </div>
          </div>
          <MultiSelect
            values={matchStatuses}
            onChange={setMatchStatuses}
            options={MATCH_STATUS_OPTIONS}
            placeholder="Status Match (Multi)"
          />
          <MultiSelect
            values={releaseStatuses}
            onChange={setReleaseStatuses}
            options={RELEASE_STATUS_OPTIONS}
            placeholder="Status Rilis (Multi)"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <div className="text-[11px] text-slate-500">
            Menampilkan <strong>{records.length}</strong> dari <strong>{totalRecords}</strong> data
            (TOP 50 server-side • Hal {page} / {totalPages}). Ketik kata kunci spesifik lalu klik{' '}
            <strong>1-Klik Cari Audit</strong>.
          </div>
          <div className="flex items-center gap-2">
            {page > 1 && (
              <button
                type="button"
                disabled={loading}
                onClick={() => runSearch(page - 1)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold"
              >
                Prev
              </button>
            )}
            {page < totalPages && (
              <button
                type="button"
                disabled={loading}
                onClick={() => runSearch(page + 1)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold"
              >
                Next
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setQ('');
                setProductName('');
                setBatchNo('');
                setMachineCode('');
                setShift('');
                setDateFrom('');
                setDateTo('');
                setMatchStatuses([]);
                setReleaseStatuses([]);
                setSortBy('analyzed_at');
                setSortDir('DESC');
                setPage(1);
                runSearch(1, {
                  q: '',
                  productName: '',
                  batchNo: '',
                  machineCode: '',
                  shift: '',
                  dateFrom: '',
                  dateTo: '',
                  matchStatuses: [],
                  releaseStatuses: [],
                  sortBy: 'analyzed_at',
                  sortDir: 'DESC',
                });
              }}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
            >
              Reset
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold"
            >
              {loading ? 'Mencari...' : '1-Klik Cari Audit'}
            </button>
          </div>
        </div>
      </form>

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
                        : rec.approval_signoff.release_status === 'REJECTED' ||
                          rec.approval_signoff.release_status === 'OOS'
                        ? 'bg-red-500/30 text-red-100'
                        : 'bg-amber-500/30 text-amber-100'
                    }`}
                  >
                    Rilis: {rec.approval_signoff.release_status}
                  </span>
                )}
                {(rec.test_attempt_no || 1) > 1 && (
                  <span className="px-2 py-0.5 rounded-full font-semibold bg-indigo-500/30 text-indigo-100">
                    Re-test #{rec.test_attempt_no}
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
                    {formatDateTime(rec.upstream_qc.sampled_at)}
                  </span>
                </div>
                <div>
                  Shift / Jenis: {rec.upstream_qc.shift} • {rec.upstream_qc.test_type} (
                  {rec.upstream_qc.volume_ml ?? '-'} mL) • Prioritas:{' '}
                  <strong>{rec.upstream_qc.priority || 'NORMAL'}</strong>
                </div>
                {rec.upstream_qc.started_at && (
                  <div className="tabular-nums text-[11px] text-slate-600">
                    Mulai Uji: {formatDateTime(rec.upstream_qc.started_at)}
                    {rec.upstream_qc.completed_at
                      ? ` → Selesai: ${formatDateTime(rec.upstream_qc.completed_at)}`
                      : ''}
                  </div>
                )}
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
                  {rec.downstream_lab.brand_model ? ` • ${rec.downstream_lab.brand_model}` : ''}
                </div>
                <div>
                  Analis Personal: <strong>{rec.downstream_lab.analyst_name}</strong> • Waktu:{' '}
                  <span className="tabular-nums">{formatDateTime(rec.downstream_lab.analyzed_at)}</span>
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
                        <span className="text-slate-500">
                          {' '}
                          ({formatDateTime(rec.approval_signoff.reviewed_at)})
                        </span>
                      )}
                    </div>
                    <div>
                      Disetujui / Dirilis Oleh (PM):{' '}
                      <strong>{rec.approval_signoff.released_by_name || 'Menunggu Release'}</strong>
                      {rec.approval_signoff.released_at && (
                        <span className="text-slate-500">
                          {' '}
                          ({formatDateTime(rec.approval_signoff.released_at)})
                        </span>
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
                      className="tremor-btn-primary py-1.5 px-3 text-xs"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Buka Lampiran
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
          <div className="tremor-card w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-gray-900 dark:text-slate-50 truncate">
                {pdfTitle}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={pdfBlobUrl}
                  download={attachmentFilename || 'lampiran'}
                  className="tremor-btn-secondary py-1 px-2.5 text-xs"
                >
                  Unduh Lampiran
                </a>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(pdfBlobUrl);
                    setPdfBlobUrl(null);
                    setAttachmentFilename('');
                  }}
                  className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-500"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {/\.(png|jpe?g|gif|webp)$/i.test(attachmentFilename) ? (
              <div className="flex-1 overflow-auto bg-gray-100 dark:bg-slate-950 flex items-center justify-center p-4">
                <img
                  src={pdfBlobUrl}
                  alt={pdfTitle}
                  className="max-w-full max-h-full object-contain rounded border border-gray-200 dark:border-slate-800"
                />
              </div>
            ) : (
              <iframe src={pdfBlobUrl} title={pdfTitle} className="flex-1 w-full border-0 bg-white" />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
