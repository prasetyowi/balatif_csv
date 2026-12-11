import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileCheck2, FileText, Lock, X, XCircle } from 'lucide-react';
import { apiFetch, apiFetchBlobUrl, getToken } from '../../lib/api';
import { formatDateTime } from '../../lib/datetime';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { MultiSelect } from '../../components/MultiSelect';
import { useAuth } from '../../context/AuthContext';

const MATCH_STATUS_OPTIONS = [
  { value: 'MATCHED', label: 'MATCHED' },
  { value: 'UNMATCHED', label: 'UNMATCHED' },
  { value: 'RECONCILED', label: 'RECONCILED' },
  { value: 'UNRECOGNIZED_TEMPLATE', label: 'UNRECOGNIZED_TEMPLATE' },
  { value: 'NEEDS_REVIEW', label: 'NEEDS_REVIEW' },
];

const RELEASE_STATUS_OPTIONS = [
  { value: 'PENDING_SPV', label: 'PENDING_SPV' },
  { value: 'PENDING_PM', label: 'PENDING_PM' },
  { value: 'RELEASED', label: 'RELEASED' },
  { value: 'REJECTED', label: 'REJECTED' },
  { value: 'OOS', label: 'OOS' },
  { value: 'SUPERSEDED', label: 'SUPERSEDED' },
];

interface IngestErrorRow {
  ingest_error_logs_id: string;
  occurred_at: string;
  source_agent: string;
  machine_code: string | null;
  instrument_type: string | null;
  pdf_original_filename: string;
  sha256_checksum: string | null;
  error_stage: string;
  http_status: number | null;
  error_message: string;
  failed_file_path: string | null;
}

interface LabResultRow {
  lab_results_id: string;
  sample_name: string | null;
  result_id: string | null;
  template_code?: string;
  instrument_serial_no?: string | null;
  method_name?: string | null;
  evaluation_status?: 'PASS' | 'FAIL' | 'INFO';
  parameters?: Array<{
    param_name: string;
    param_value_num: number | null;
    param_value_text: string;
    unit: string | null;
    is_primary: boolean | number;
  }>;
  machine_code: string | null;
  machine_name: string | null;
  generation_tag: string | null;
  analyst_name: string | null;
  analyzed_at: string | null;
  vial_no: string | null;
  injection_no: string | null;
  injection_volume: number | null;
  run_time_min: number | null;
  pdf_original_filename: string;
  sha256_checksum: string;
  match_status: string;
  release_status: 'PENDING_SPV' | 'PENDING_PM' | 'RELEASED' | 'REJECTED' | 'OOS' | 'SUPERSEDED';
  retest_of_lab_result_id?: string | null;
  superseded_by_id?: string | null;
  test_attempt_no?: number | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  released_by_name: string | null;
  released_at: string | null;
  rejected_by_name?: string | null;
  rejected_by_role?: string | null;
  rejected_at?: string | null;
  rejection_note: string | null;
  pending_approval_id: string | null;
  pending_approval_level: number | null;
  pending_submitted_by_id: string | null;
  format_version: string;
  batch_no: string | null;
  product_name: string | null;
  sampled_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  waiting_time_minutes?: number | null;
  started_by_name?: string | null;
  detected_instrument_code?: string | null;
  mismatch_reason?: string | null;
  calibration_status_on_test_date?: string;
  calibration_certificate_no?: string | null;
  calibration_valid_until?: string | null;
}

export const LabResultsPage: React.FC = () => {
  const { user, can } = useAuth();
  const [rows, setRows] = useState<LabResultRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [matchStatuses, setMatchStatuses] = useState<string[]>([]);
  const [releaseStatuses, setReleaseStatuses] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState('analyzed_at');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState('');

  const [reviewTarget, setReviewTarget] = useState<LabResultRow | null>(null);
  const [detailRow, setDetailRow] = useState<LabResultRow | null>(null);
  const [limsModalOpen, setLimsModalOpen] = useState(false);
  const [limsQuery, setLimsQuery] = useState('');
  const [limsFormat, setLimsFormat] = useState<'pdf' | 'xlsx'>('pdf');
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [rejectType, setRejectType] = useState<'REJECTED' | 'OOS'>('REJECTED');
  const [decisionNote, setDecisionNote] = useState('');

  const [activeTab, setActiveTab] = useState<'results' | 'ingest_errors'>('results');
  const [errRows, setErrRows] = useState<IngestErrorRow[]>([]);
  const [totalErrRows, setTotalErrRows] = useState(0);
  const [errPage, setErrPage] = useState(1);
  const [errTotalPages, setErrTotalPages] = useState(1);
  const [errSearch, setErrSearch] = useState('');
  const [errSortBy, setErrSortBy] = useState('occurred_at');
  const [errSortDir, setErrSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [errLoading, setErrLoading] = useState(false);

  const loadResults = async (
    nextPage = page,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC',
    overrideMatchStatuses?: string[],
    overrideReleaseStatuses?: string[]
  ) => {
    setError('');
    setLoading(true);
    try {
      const searchTerm = overrideSearch !== undefined ? overrideSearch : search;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : sortBy;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : sortDir;
      const mStatuses = overrideMatchStatuses !== undefined ? overrideMatchStatuses : matchStatuses;
      const rStatuses =
        overrideReleaseStatuses !== undefined ? overrideReleaseStatuses : releaseStatuses;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (searchTerm.trim()) p.set('search', searchTerm.trim());
      if (mStatuses.length > 0) p.set('match_status', mStatuses.join(','));
      if (rStatuses.length > 0) p.set('release_status', rStatuses.join(','));
      const res = await apiFetch<{
        data: LabResultRow[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/lab/results?${p.toString()}`);
      setRows(res.data);
      setTotalRows(Number(res.total ?? res.data.length));
      setPage(Number(res.page ?? nextPage));
      setTotalPages(Number(res.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const loadIngestErrors = async (
    nextPage = errPage,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setErrLoading(true);
    try {
      const s = overrideSearch !== undefined ? overrideSearch : errSearch;
      const sb = overrideSortBy !== undefined ? overrideSortBy : errSortBy;
      const sd = overrideSortDir !== undefined ? overrideSortDir : errSortDir;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sb);
      p.set('sort_dir', sd);
      if (s.trim()) p.set('search', s.trim());
      const res = await apiFetch<{
        data: IngestErrorRow[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/lab/ingest-errors?${p.toString()}`);
      setErrRows(res.data);
      setTotalErrRows(Number(res.total ?? res.data.length));
      setErrPage(Number(res.page ?? nextPage));
      setErrTotalPages(Number(res.total_pages ?? 1));
    } catch {
      // swallow secondary load errors
    } finally {
      setErrLoading(false);
    }
  };

  useEffect(() => {
    loadResults(1);
    loadIngestErrors(1);
  }, []);

  const openPdf = async (r: LabResultRow) => {
    setError('');
    try {
      const url = await apiFetchBlobUrl(`/api/lab/results/${r.lab_results_id}/pdf`);
      setActiveTitle(`${r.sample_name} — ${r.pdf_original_filename} (SHA-256 Verified)`);
      setPdfBlobUrl(url);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const closePdf = () => {
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    setPdfBlobUrl(null);
  };

  const handleReleaseDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget?.pending_approval_id) return;
    setError('');
    setMessage('');
    try {
      const endpoint =
        decision === 'APPROVE'
          ? `/api/approvals/${reviewTarget.pending_approval_id}/approve`
          : `/api/approvals/${reviewTarget.pending_approval_id}/reject`;
      const res = await apiFetch<any>(endpoint, {
        method: 'POST',
        body: JSON.stringify(
          decision === 'REJECT'
            ? { decision_note: decisionNote, reject_type: rejectType }
            : { decision_note: decisionNote }
        ),
      });
      setMessage(
        `Status rilis hasil uji '${reviewTarget.sample_name}' diperbarui menjadi ${res.entity_status}.`
      );
      setReviewTarget(null);
      setDecisionNote('');
      setRejectType('REJECTED');
      window.dispatchEvent(new Event('balatif:refresh-approval-badge'));
      loadResults();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const releasedCount = rows.filter((r) => r.release_status === 'RELEASED').length;
  const pendingCount = rows.filter(
    (r) => r.release_status === 'PENDING_SPV' || r.release_status === 'PENDING_PM'
  ).length;
  const quarantineCount = rows.filter(
    (r) =>
      r.match_status === 'UNMATCHED' ||
      r.match_status === 'UNRECOGNIZED_TEMPLATE' ||
      r.match_status === 'NEEDS_REVIEW'
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="tremor-page-title">Hasil Uji Laboratorium</h1>
          <p className="tremor-page-subtitle mt-0.5 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-emerald-600" />
            Arsip PDF SHA-256 · Alur rilis: PENDING_SPV → PENDING_PM → RELEASED
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setLimsQuery(search || '');
              setLimsModalOpen(true);
            }}
            className="tremor-btn-secondary text-xs"
          >
            <FileText className="w-3.5 h-3.5" />
            Generate Report LIMS
          </button>
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('results')}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors ${activeTab === 'results'
              ? 'bg-blue-600 text-white'
              : 'text-gray-600 hover:text-gray-900'
              }`}
          >
            Hasil Uji ({totalRows})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('ingest_errors');
              loadIngestErrors(1);
            }}
            className={`px-3 py-1.5 rounded-md font-medium flex items-center gap-1.5 transition-colors ${activeTab === 'ingest_errors'
              ? 'bg-rose-600 text-white'
              : 'text-gray-600 hover:text-gray-900'
              }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Log Gagal ({totalErrRows})
          </button>
          </div>
        </div>
      </div>

      {activeTab === 'results' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="tremor-card-padded border-l-4 !border-l-blue-600">
            <div className="tremor-kpi-label">Total Hasil</div>
            <div className="tremor-kpi-value mt-1">{totalRows}</div>
          </div>
          <div className="tremor-card-padded border-l-4 !border-l-emerald-600">
            <div className="tremor-kpi-label">Released (Halaman Ini)</div>
            <div className="tremor-kpi-value mt-1 text-emerald-700 dark:text-emerald-400">
              {releasedCount}
            </div>
          </div>
          <div className="tremor-card-padded border-l-4 !border-l-amber-500">
            <div className="tremor-kpi-label">Menunggu Rilis</div>
            <div className="tremor-kpi-value mt-1 text-amber-700 dark:text-amber-400">
              {pendingCount}
            </div>
          </div>
          <div className="tremor-card-padded border-l-4 !border-l-rose-600">
            <div className="tremor-kpi-label">Perlu Tinjauan</div>
            <div className="tremor-kpi-value mt-1 text-rose-700 dark:text-rose-400">
              {quarantineCount}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
          {message}
        </div>
      )}

      {activeTab === 'ingest_errors' ? (
        <div className="bg-white rounded-xl border border-red-200 shadow-sm">
          <div className="p-3.5 bg-red-50 border-b border-red-200 text-xs text-red-900">
            <strong>Log Kegagalan Ingest Persisten:</strong> Mencatat PDF gagal parsing, penolakan HTTP
            4xx (mis. mesin tidak dikenal / checksum gagal), serta penolakan duplikasi SHA-256.
          </div>
          <DataTableToolbar
            searchValue={errSearch}
            onSearchChange={setErrSearch}
            searchPlaceholder="Ketik Nama File, Kode Mesin, Tahap Error, Pesan lalu klik Cari..."
            sortBy={errSortBy}
            onSortByChange={setErrSortBy}
            sortOptions={[
              { value: 'occurred_at', label: 'Urut: Waktu Kejadian' },
              { value: 'error_stage', label: 'Urut: Tahap Error' },
              { value: 'pdf_original_filename', label: 'Urut: Nama File' },
              { value: 'machine_code', label: 'Urut: Kode Mesin' },
              { value: 'http_status', label: 'Urut: HTTP Status' },
            ]}
            sortDir={errSortDir}
            onSortDirChange={setErrSortDir}
            onSubmit={() => loadIngestErrors(1)}
            onReset={() => {
              setErrSearch('');
              setErrSortBy('occurred_at');
              setErrSortDir('DESC');
              setErrPage(1);
              loadIngestErrors(1, '', 'occurred_at', 'DESC');
            }}
            loading={errLoading}
            shownCount={errRows.length}
            totalCount={totalErrRows}
            page={errPage}
            totalPages={errTotalPages}
            onPageChange={(nextPage) => loadIngestErrors(nextPage)}
            limit={50}
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-600">
                  <th className="py-2.5 px-3">Waktu Kejadian</th>
                  <th className="py-2.5 px-3">Tahap & HTTP</th>
                  <th className="py-2.5 px-3">File & Mesin</th>
                  <th className="py-2.5 px-3">SHA-256</th>
                  <th className="py-2.5 px-3">Pesan Error & Lokasi Failed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {errRows.map((er) => (
                  <tr key={er.ingest_error_logs_id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                      {formatDateTime(er.occurred_at)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="inline-flex px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-bold text-[10px]">
                        {er.error_stage}
                      </span>
                      {er.http_status && (
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          HTTP {er.http_status}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900">{er.pdf_original_filename}</div>
                      <div className="text-[11px] text-slate-500">
                        Mesin: {er.machine_code || '-'} • Instrumen: {er.instrument_type || '-'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[10px] text-slate-500">
                      {er.sha256_checksum ? `${er.sha256_checksum.slice(0, 18)}...` : '-'}
                    </td>
                    <td className="py-2.5 px-3 max-w-md">
                      <div className="text-red-800 break-words">{er.error_message}</div>
                      {er.failed_file_path && (
                        <div className="text-[10px] font-mono text-slate-500 mt-1 break-all">
                          Folder Failed: {er.failed_file_path}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {errRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      Belum ada catatan kegagalan ingest.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="tremor-card overflow-hidden">
          <DataTableToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Ketik Sample Name, Batch, Analis, Instrumen lalu klik Cari..."
            sortBy={sortBy}
            onSortByChange={setSortBy}
            sortOptions={[
              { value: 'analyzed_at', label: 'Urut: Waktu Analisis' },
              { value: 'sampled_at', label: 'Urut: sampled_at' },
              { value: 'started_at', label: 'Urut: started_at' },
              { value: 'completed_at', label: 'Urut: completed_at' },
              { value: 'waiting_time_minutes', label: 'Urut: waiting_time_minutes' },
              { value: 'started_by_name', label: 'Urut: started_by' },
              { value: 'sample_name', label: 'Urut: Sample Name' },
              { value: 'machine_code', label: 'Urut: Instrumen' },
              { value: 'release_status', label: 'Urut: Status Rilis' },
            ]}
            sortDir={sortDir}
            onSortDirChange={setSortDir}
            extraFilters={
              <>
                <div className="w-44">
                  <MultiSelect
                    values={matchStatuses}
                    onChange={setMatchStatuses}
                    options={MATCH_STATUS_OPTIONS}
                    placeholder="Status Match (Multi)"
                  />
                </div>
                <div className="w-44">
                  <MultiSelect
                    values={releaseStatuses}
                    onChange={setReleaseStatuses}
                    options={RELEASE_STATUS_OPTIONS}
                    placeholder="Status Rilis (Multi)"
                  />
                </div>
              </>
            }
            hasActiveFilters={matchStatuses.length > 0 || releaseStatuses.length > 0}
            onSubmit={() => loadResults(1)}
            onReset={() => {
              setSearch('');
              setMatchStatuses([]);
              setReleaseStatuses([]);
              setSortBy('analyzed_at');
              setSortDir('DESC');
              setPage(1);
              loadResults(1, '', 'analyzed_at', 'DESC', [], []);
            }}
            loading={loading}
            shownCount={rows.length}
            totalCount={totalRows}
            page={page}
            totalPages={totalPages}
            onPageChange={(nextPage) => loadResults(nextPage)}
            limit={50}
          />
          <div className="overflow-x-auto">
            <table className="tremor-table">
              <thead>
                <tr>
                  <th>Sampel</th>
                  <th>Instrumen & Parameter</th>
                  <th>Sampling</th>
                  <th>Mulai</th>
                  <th>Selesai</th>
                  <th>Analis Mulai</th>
                  <th>Waktu Tunggu</th>
                  <th>Status</th>
                  <th>SHA-256</th>
                  <th className="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const canProcessRelease =
                    Boolean(r.pending_approval_id) &&
                    can('LAB_RESULTS', 'approve') &&
                    (user?.approval_level ?? 0) >= (r.pending_approval_level ?? 99) &&
                    (r.pending_submitted_by_id !== user?.mst_users_id ||
                      (user?.approval_level ?? 0) >= 2);

                  return (
                    <tr key={r.lab_results_id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-3">
                        <div className="font-mono font-bold text-slate-900">{r.sample_name}</div>
                        <div className="text-slate-500">
                          {r.product_name || '-'} {r.batch_no ? `• Batch ${r.batch_no}` : ''}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Result ID: <span className="font-mono">{r.result_id || '-'}</span>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold">
                          {r.machine_code} ({r.generation_tag})
                        </div>
                        {r.detected_instrument_code &&
                          r.detected_instrument_code !== r.machine_code && (
                            <div className="text-[10px] font-semibold text-amber-700">
                              PDF menyebut: {r.detected_instrument_code}
                            </div>
                          )}
                        <div className="text-slate-700">{r.analyst_name}</div>
                        <div className="tabular-nums text-[11px] text-slate-500">
                          {formatDateTime(r.analyzed_at)}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {r.parameters && r.parameters.length > 0 ? (
                            <span className="inline-flex flex-wrap gap-1.5">
                              {r.template_code && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono">
                                  {r.template_code}
                                </span>
                              )}
                              {r.parameters.slice(0, 4).map((p, idx) => (
                                <span
                                  key={idx}
                                  className={`px-1.5 py-0.5 rounded ${
                                    p.is_primary
                                      ? 'bg-blue-50 text-blue-800 font-semibold border border-blue-200'
                                      : 'bg-slate-50 text-slate-600'
                                  }`}
                                >
                                  {p.param_name}: {p.param_value_text}
                                </span>
                              ))}
                            </span>
                          ) : (
                            <>
                              Vial: {r.vial_no || '-'} | Inj: {r.injection_no || '-'} | Vol:{' '}
                              {r.injection_volume ?? '-'} µL | Run: {r.run_time_min ?? '-'} mnt
                            </>
                          )}
                        </div>
                        {r.calibration_status_on_test_date && (
                          <div className="mt-1">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${r.calibration_status_on_test_date === 'VALID_ON_TEST_DATE'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                                }`}
                            >
                              Kalibrasi: {r.calibration_status_on_test_date}
                              {r.calibration_certificate_no ? ` (${r.calibration_certificate_no})` : ''}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                        {formatDateTime(r.sampled_at)}
                      </td>
                      <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                        {formatDateTime(r.started_at)}
                      </td>
                      <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                        {formatDateTime(r.completed_at)}
                      </td>
                      <td className="py-3 px-3">
                        {r.started_by_name || <span className="text-slate-400">-</span>}
                      </td>
                      <td className="py-3 px-3 tabular-nums whitespace-nowrap font-medium">
                        {r.waiting_time_minutes !== null && r.waiting_time_minutes !== undefined
                          ? `${r.waiting_time_minutes} mnt`
                          : '-'}
                      </td>
                      <td className="py-3 px-3 min-w-[240px]">
                        <div className="flex items-center flex-wrap gap-1.5 mb-1.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide whitespace-nowrap ${r.match_status === 'MATCHED'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : r.match_status === 'RECONCILED'
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                              }`}
                          >
                            {r.match_status}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide whitespace-nowrap ${r.release_status === 'RELEASED'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : r.release_status === 'REJECTED' || r.release_status === 'OOS'
                                ? 'bg-red-100 text-red-800 border border-red-200'
                                : r.release_status === 'SUPERSEDED'
                                  ? 'bg-slate-100 text-slate-700 border border-slate-300'
                                  : r.release_status === 'PENDING_PM'
                                    ? 'bg-purple-50 text-purple-800 border border-purple-200'
                                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                          >
                            {r.release_status}
                          </span>
                          {(Number(r.test_attempt_no || 1) > 1 || r.retest_of_lab_result_id) && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                              Re-test #{r.test_attempt_no || 2}
                            </span>
                          )}
                          {r.superseded_by_id && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                              Ada Re-test
                            </span>
                          )}
                        </div>

                        <div className="space-y-1 text-[11px] leading-snug">
                          {r.match_status === 'UNMATCHED' && r.mismatch_reason && (
                            <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] leading-snug">
                              <span className="font-semibold">Alasan Unmatched:</span>{' '}
                              {r.mismatch_reason}
                            </div>
                          )}
                          {r.reviewed_by_name && (
                            <div className="text-slate-600">
                              <span className="text-slate-400">Review:</span>{' '}
                              <span className="font-medium text-slate-800">{r.reviewed_by_name}</span>
                              {r.reviewed_at && (
                                <span className="block text-[10px] text-slate-400 tabular-nums">
                                  {formatDateTime(r.reviewed_at)}
                                </span>
                              )}
                            </div>
                          )}
                          {r.released_by_name && (
                            <div className="text-emerald-700">
                              <span className="font-semibold">Release:</span>{' '}
                              <span className="font-medium">{r.released_by_name}</span>
                              {r.released_at && (
                                <span className="block text-[10px] text-emerald-600/80 tabular-nums">
                                  {formatDateTime(r.released_at)}
                                </span>
                              )}
                            </div>
                          )}
                          {!r.reviewed_by_name &&
                            !r.released_by_name &&
                            !r.rejected_by_name &&
                            r.release_status === 'PENDING_SPV' && (
                              <div className="text-[10px] text-amber-700">
                                Menunggu Review Supervisor
                              </div>
                            )}
                          {r.release_status === 'PENDING_PM' && !r.released_by_name && (
                            <div className="text-[10px] text-purple-700">
                              Menunggu Final Release Plant Manager
                            </div>
                          )}
                        </div>

                        {(r.rejected_by_name || r.rejection_note) && (
                          <div className="mt-1.5 p-2 rounded-lg bg-red-50 border border-red-200 text-[11px] leading-snug space-y-0.5">
                            {r.rejected_by_name && (
                              <div className="text-red-800">
                                <span className="font-semibold">Ditolak oleh:</span>{' '}
                                {r.rejected_by_name}
                                {r.rejected_by_role && (
                                  <span className="text-[10px] text-red-600">
                                    {' '}
                                    ({r.rejected_by_role})
                                  </span>
                                )}
                                {r.rejected_at && (
                                  <span className="block text-[10px] text-red-500 tabular-nums mt-0.5">
                                    {formatDateTime(r.rejected_at)}
                                  </span>
                                )}
                              </div>
                            )}
                            {r.rejection_note && (
                              <div className="text-red-700 break-words">
                                <span className="font-semibold">Alasan:</span> {r.rejection_note}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-[10px] text-slate-500">
                        {r.sha256_checksum.slice(0, 18)}...
                      </td>
                      <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                        {canProcessRelease && (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewTarget(r);
                              setDecision('APPROVE');
                              setDecisionNote('');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
                          >
                            {r.release_status === 'PENDING_PM' ? 'Final Release' : 'Review Spv'}
                          </button>
                        )}
                        {r.format_version === 'FORMAT_BARU' ? (
                          <button
                            type="button"
                            onClick={() => openPdf(r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold border border-blue-200"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            Buka PDF
                          </button>
                        ) : (
                          <span className="text-slate-400">Arsip Lama</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleReleaseDecision}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-slate-900">
              {reviewTarget.release_status === 'PENDING_PM'
                ? 'Final Release Hasil Uji (Plant Manager)'
                : 'Review Hasil Uji (Supervisor)'}{' '}
              — {reviewTarget.sample_name}
            </h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDecision('APPROVE')}
                className={`flex-1 py-2 rounded-lg text-xs font-bold border flex items-center justify-center gap-1 ${decision === 'APPROVE'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-slate-300'
                  }`}
              >
                <CheckCircle2 className="w-4 h-4" /> Setujui / Release
              </button>
              <button
                type="button"
                onClick={() => setDecision('REJECT')}
                className={`flex-1 py-2 rounded-lg text-xs font-bold border flex items-center justify-center gap-1 ${decision === 'REJECT'
                  ? 'bg-red-600 text-white border-red-600'
                  : 'bg-white text-slate-700 border-slate-300'
                  }`}
              >
                <XCircle className="w-4 h-4" /> Tolak (Reject / OOS)
              </button>
            </div>
            {decision === 'REJECT' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kategori Penolakan *
                </label>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setRejectType('REJECTED')}
                    className={`flex-1 py-1.5 px-2 rounded-lg border font-semibold ${rejectType === 'REJECTED'
                      ? 'bg-red-50 border-red-500 text-red-800'
                      : 'bg-white border-slate-300 text-slate-600'
                      }`}
                  >
                    REJECTED (Review/Admin)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRejectType('OOS')}
                    className={`flex-1 py-1.5 px-2 rounded-lg border font-semibold ${rejectType === 'OOS'
                      ? 'bg-red-50 border-red-500 text-red-800'
                      : 'bg-white border-slate-300 text-slate-600'
                      }`}
                  >
                    OOS (Out of Spec → Re-test)
                  </button>
                </div>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Keputusan (decision_note) {decision === 'REJECT' ? '*' : '(Opsional)'}
              </label>
              <textarea
                required={decision === 'REJECT'}
                rows={3}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold"
              >
                Konfirmasi
              </button>
            </div>
          </form>
        </div>
      )}

      {limsModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="tremor-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold text-gray-900 dark:text-slate-50">
                Generate Report LIMS
              </h3>
              <button
                type="button"
                onClick={() => setLimsModalOpen(false)}
                className="text-gray-400 hover:text-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">
                  No. Batch / Sample Name (atau ketik ALL untuk semua)
                </label>
                <input
                  value={limsQuery}
                  onChange={(e) => setLimsQuery(e.target.value)}
                  placeholder="Contoh: B261201 atau ALL"
                  className="tremor-input"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Format Output</label>
                <select
                  value={limsFormat}
                  onChange={(e) => setLimsFormat(e.target.value as 'pdf' | 'xlsx')}
                  className="tremor-input"
                >
                  <option value="pdf">PDF (Dengan Watermark Draft / Final)</option>
                  <option value="xlsx">Excel (.xlsx)</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLimsModalOpen(false)}
                className="tremor-btn-secondary"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = limsQuery.trim() || 'ALL';
                  const url = `/api/reports/lims/${encodeURIComponent(target)}?format=${limsFormat}`;
                  try {
                    const tok = getToken();
                    const res = await fetch(url, {
                      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
                    });
                    if (!res.ok) throw new Error('Gagal menghasilkan report LIMS');
                    const blob = await res.blob();
                    const blobUrl = URL.createObjectURL(blob);
                    if (limsFormat === 'pdf') {
                      setActiveTitle(`Report LIMS (${target})`);
                      setPdfBlobUrl(blobUrl);
                    } else {
                      const a = document.createElement('a');
                      a.href = blobUrl;
                      a.download = `LIMS-${target}.xlsx`;
                      a.click();
                      URL.revokeObjectURL(blobUrl);
                    }
                    setLimsModalOpen(false);
                  } catch (err) {
                    setError((err as Error).message);
                  }
                }}
                className="tremor-btn-primary"
              >
                Unduh / Pratinjau
              </button>
            </div>
          </div>
        </div>
      )}

      {pdfBlobUrl && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="text-sm font-bold text-slate-900">{activeTitle}</div>
              <button
                type="button"
                onClick={closePdf}
                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <iframe src={pdfBlobUrl} title={activeTitle} className="flex-1 w-full border-0" />
          </div>
        </div>
      )}
    </div>
  );
};
