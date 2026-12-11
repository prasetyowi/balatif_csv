import React, { useEffect, useState } from 'react';
import { Cpu, Upload, X } from 'lucide-react';
import { apiFetch, getToken } from '../lib/api';

interface LabMachineOption {
  mst_machines_id: string;
  machine_code: string;
  machine_name: string;
  brand_model: string;
  input_profile_code?: string | null;
}

interface QcSampleTarget {
  qc_samples_id: string;
  sample_name: string;
  product_name: string;
  batch_no: string;
}

interface ManualInstrumentModalProps {
  sample: QcSampleTarget | null;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export const ManualInstrumentModal: React.FC<ManualInstrumentModalProps> = ({
  sample,
  onClose,
  onSuccess,
}) => {
  const [machines, setMachines] = useState<LabMachineOption[]>([]);
  const [loadingMachines, setLoadingMachines] = useState(false);
  const [selectedMachine, setSelectedMachine] = useState<LabMachineOption | null>(null);
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Dynamic profile field state
  const [analyzedAt, setAnalyzedAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [evaluationStatus, setEvaluationStatus] = useState<'PASS' | 'FAIL' | 'INFO'>('INFO');
  const [calculationNotes, setCalculationNotes] = useState('');

  // pH SevenCompact
  const [phVal, setPhVal] = useState('');
  const [phTemp, setPhTemp] = useState('');
  const [phTempMode, setPhTempMode] = useState('ATC');
  const [phBuffer, setPhBuffer] = useState('2.00, 4.01, 7.00, 10.00');
  const [phMethod, setPhMethod] = useState('M0173');
  const [phSensor, setPhSensor] = useState('PureProISM');
  const [phOperator, setPhOperator] = useState('');

  // TOC 450
  const [tocPpb, setTocPpb] = useState('');
  const [tocCond, setTocCond] = useState('');
  const [tocHours, setTocHours] = useState('');

  // OHAUS Scale
  const [weightVal, setWeightVal] = useState('');
  const [weightUnit, setWeightUnit] = useState<'g' | 'mg'>('g');
  const [weightMode, setWeightMode] = useState<'Net' | 'Gross' | 'Tare'>('Net');

  // Conductivity
  const [condVal, setCondVal] = useState('');
  const [condUnit, setCondUnit] = useState<'µS/cm' | 'mS/cm'>('µS/cm');
  const [condTemp, setCondTemp] = useState('');

  // Standard fallback (Master Mesin Baru)
  const [stdMainVal, setStdMainVal] = useState('');
  const [stdUnit, setStdUnit] = useState('');

  useEffect(() => {
    if (!sample) return;
    setError('');
    setSelectedMachine(null);
    setEvidenceFile(null);
    setLoadingMachines(true);
    apiFetch<{ data: LabMachineOption[] }>('/api/machines?area=LAB&active_only=true&limit=100')
      .then((res) => setMachines(res.data || []))
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoadingMachines(false));
  }, [sample]);

  if (!sample) return null;

  const profileCode = String(selectedMachine?.input_profile_code || 'STANDARD_NOTES').toUpperCase();

  const buildParameters = () => {
    if (profileCode === 'PH_SEVENCOMPACT') {
      return [
        { param_name: 'Nilai pH', value_num: Number(phVal), value_text: phVal, unit: 'pH', is_primary: true },
        { param_name: 'Suhu', value_num: phTemp ? Number(phTemp) : null, value_text: `${phTemp} °C`, unit: '°C', is_primary: false },
        { param_name: 'Mode Suhu', value_num: null, value_text: phTempMode, unit: null, is_primary: false },
        { param_name: 'Buffer Kalibrasi', value_num: null, value_text: phBuffer, unit: null, is_primary: false },
        { param_name: 'Sensor', value_num: null, value_text: phSensor, unit: null, is_primary: false },
      ];
    }
    if (profileCode === 'TOC_450') {
      return [
        { param_name: 'TOC', value_num: Number(tocPpb), value_text: `${tocPpb} ppbC`, unit: 'ppbC', is_primary: true },
        { param_name: 'Conductivity', value_num: tocCond ? Number(tocCond) : null, value_text: `${tocCond} µS/cm`, unit: 'µS/cm', is_primary: false },
        { param_name: 'Jam Operasi', value_num: tocHours ? Number(tocHours) : null, value_text: `${tocHours} hrs`, unit: 'hrs', is_primary: false },
      ];
    }
    if (profileCode === 'OHAUS_SCALE') {
      return [
        { param_name: 'Berat Pengukuran', value_num: Number(weightVal), value_text: `${weightVal} ${weightUnit}`, unit: weightUnit, is_primary: true },
        { param_name: 'Mode Timbang', value_num: null, value_text: weightMode, unit: null, is_primary: false },
      ];
    }
    if (profileCode === 'CONDUCTIVITY') {
      return [
        { param_name: 'Conductivity', value_num: Number(condVal), value_text: `${condVal} ${condUnit}`, unit: condUnit, is_primary: true },
        { param_name: 'Suhu', value_num: condTemp ? Number(condTemp) : null, value_text: `${condTemp} °C`, unit: '°C', is_primary: false },
      ];
    }
    return [
      {
        param_name: 'Hasil Utama',
        value_num: stdMainVal && !Number.isNaN(Number(stdMainVal)) ? Number(stdMainVal) : null,
        value_text: stdUnit ? `${stdMainVal} ${stdUnit}` : stdMainVal,
        unit: stdUnit || null,
        is_primary: true,
      },
    ];
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMachine || !evidenceFile) return;
    setError('');
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('qc_sample_id', sample.qc_samples_id);
      fd.append('machine_id', selectedMachine.mst_machines_id);
      fd.append('analyzed_at', analyzedAt ? `${analyzedAt}:00+07:00` : new Date().toISOString());
      fd.append('evaluation_status', evaluationStatus);
      fd.append('parameters', JSON.stringify(buildParameters()));
      if (profileCode === 'PH_SEVENCOMPACT' && phMethod) fd.append('method_name', phMethod);
      if (profileCode === 'PH_SEVENCOMPACT' && phOperator) fd.append('analyst_name', phOperator);
      if (calculationNotes.trim()) fd.append('calculation_notes', calculationNotes.trim());
      fd.append('evidence_file', evidenceFile);

      const token = getToken();
      const res = await fetch('/api/lab/manual-results', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Gagal menyimpan hasil alat');
      }
      onSuccess(
        `Hasil alat ${selectedMachine.machine_code} untuk sampel ${sample.sample_name} disimpan (${json.approval_status}).`
      );
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="tremor-card max-w-2xl w-full p-6 space-y-4 my-8">
        <div className="flex items-center justify-between border-b border-gray-200 dark:border-slate-800 pb-3">
          <div>
            <h2 className="text-base font-semibold text-gray-900 dark:text-slate-50">
              Input Hasil Alat QC Labs
            </h2>
            <p className="text-xs text-gray-500 dark:text-slate-400">
              Sampel: <span className="font-mono font-semibold">{sample.sample_name}</span> ·{' '}
              {sample.product_name} (Batch {sample.batch_no})
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {!selectedMachine ? (
          <div className="space-y-3">
            <div className="text-xs font-medium text-gray-700 dark:text-slate-300">
              Pilih Instrumen Lab (dari Master Mesin):
            </div>
            {loadingMachines ? (
              <div className="text-xs text-gray-500 py-4">Memuat daftar instrumen...</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto">
                {machines.map((m) => (
                  <button
                    key={m.mst_machines_id}
                    type="button"
                    onClick={() => setSelectedMachine(m)}
                    className="text-left p-3 rounded-lg border border-gray-200 dark:border-slate-800 hover:border-blue-600 hover:bg-blue-50/40 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-xs text-gray-900 dark:text-slate-50 flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-blue-600" />
                        {m.machine_code}
                      </span>
                      <span className="tremor-badge tremor-badge-neutral text-[10px]">
                        {m.input_profile_code || 'STANDARD_NOTES'}
                      </span>
                    </div>
                    <div className="text-xs text-gray-600 dark:text-slate-400 mt-1 truncate">
                      {m.machine_name}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800">
              <div>
                <span className="font-semibold text-gray-900 dark:text-slate-50">
                  {selectedMachine.machine_code} — {selectedMachine.machine_name}
                </span>
                <span className="ml-2 tremor-badge tremor-badge-blue text-[10px]">
                  {profileCode}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMachine(null)}
                className="text-blue-600 hover:underline font-medium"
              >
                Ganti Alat
              </button>
            </div>

            {profileCode === 'PH_SEVENCOMPACT' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Nilai pH *</label>
                  <input required type="number" step="0.001" value={phVal} onChange={(e) => setPhVal(e.target.value)} placeholder="6.59" className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Suhu (°C) *</label>
                  <input required type="number" step="0.1" value={phTemp} onChange={(e) => setPhTemp(e.target.value)} placeholder="25.8" className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Mode Suhu</label>
                  <select value={phTempMode} onChange={(e) => setPhTempMode(e.target.value)} className="tremor-input">
                    <option value="ATC">ATC</option>
                    <option value="MTC">MTC</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Buffer Kalibrasi</label>
                  <input value={phBuffer} onChange={(e) => setPhBuffer(e.target.value)} className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Kode Metode</label>
                  <input value={phMethod} onChange={(e) => setPhMethod(e.target.value)} className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Sensor</label>
                  <input value={phSensor} onChange={(e) => setPhSensor(e.target.value)} className="tremor-input" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium mb-1">Operator di Alat</label>
                  <input value={phOperator} onChange={(e) => setPhOperator(e.target.value)} placeholder="Nama operator" className="tremor-input" />
                </div>
              </div>
            )}

            {profileCode === 'TOC_450' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium mb-1">Nilai TOC (ppbC) *</label>
                  <input required type="number" step="0.01" value={tocPpb} onChange={(e) => setTocPpb(e.target.value)} placeholder="24" className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Conductivity (µS/cm) *</label>
                  <input required type="number" step="0.001" value={tocCond} onChange={(e) => setTocCond(e.target.value)} placeholder="1.17" className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Jam Operasi / Hours</label>
                  <input type="number" step="1" value={tocHours} onChange={(e) => setTocHours(e.target.value)} placeholder="4383" className="tremor-input" />
                </div>
              </div>
            )}

            {profileCode === 'OHAUS_SCALE' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium mb-1">Berat Pengukuran *</label>
                  <input required type="number" step="0.0001" value={weightVal} onChange={(e) => setWeightVal(e.target.value)} placeholder="0.5012" className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Satuan</label>
                  <select value={weightUnit} onChange={(e) => setWeightUnit(e.target.value as 'g' | 'mg')} className="tremor-input">
                    <option value="g">g</option>
                    <option value="mg">mg</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Mode Timbang</label>
                  <select value={weightMode} onChange={(e) => setWeightMode(e.target.value as 'Net' | 'Gross' | 'Tare')} className="tremor-input">
                    <option value="Net">Net</option>
                    <option value="Gross">Gross</option>
                    <option value="Tare">Tare</option>
                  </select>
                </div>
              </div>
            )}

            {profileCode === 'CONDUCTIVITY' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium mb-1">Nilai Conductivity *</label>
                  <input required type="number" step="0.001" value={condVal} onChange={(e) => setCondVal(e.target.value)} placeholder="1.25" className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Satuan</label>
                  <select value={condUnit} onChange={(e) => setCondUnit(e.target.value as 'µS/cm' | 'mS/cm')} className="tremor-input">
                    <option value="µS/cm">µS/cm</option>
                    <option value="mS/cm">mS/cm</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Suhu (°C) *</label>
                  <input required type="number" step="0.1" value={condTemp} onChange={(e) => setCondTemp(e.target.value)} placeholder="25.0" className="tremor-input" />
                </div>
              </div>
            )}

            {profileCode === 'STANDARD_NOTES' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium mb-1">Nilai / Hasil Utama *</label>
                  <input required value={stdMainVal} onChange={(e) => setStdMainVal(e.target.value)} placeholder="125.4" className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Satuan (Opsional)</label>
                  <input value={stdUnit} onChange={(e) => setStdUnit(e.target.value)} placeholder="cP / NTU / %" className="tremor-input" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Status Evaluasi</label>
                  <select value={evaluationStatus} onChange={(e) => setEvaluationStatus(e.target.value as any)} className="tremor-input">
                    <option value="INFO">INFO</option>
                    <option value="PASS">PASS</option>
                    <option value="FAIL">FAIL</option>
                  </select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium mb-1">Waktu Uji *</label>
                <input
                  type="datetime-local"
                  required
                  value={analyzedAt}
                  onChange={(e) => setAnalyzedAt(e.target.value)}
                  className="tremor-input"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  Lampiran File Bukti (.csv, .txt, .pdf, .jpg, .png) *
                </label>
                <label className="tremor-btn-secondary w-full cursor-pointer justify-start truncate">
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {evidenceFile ? evidenceFile.name : 'Pilih file bukti wajib...'}
                  </span>
                  <input
                    type="file"
                    accept=".csv,.txt,.pdf,.jpg,.jpeg,.png"
                    onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div>
              <label className="block font-medium mb-1">
                Keterangan / Detail Perhitungan (Opsional)
              </label>
              <textarea
                rows={3}
                value={calculationNotes}
                onChange={(e) => setCalculationNotes(e.target.value)}
                placeholder="Catat rumus, pembacaan parsial, atau keterangan teknis..."
                className="tremor-input"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={onClose} className="tremor-btn-secondary">
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting || !evidenceFile}
                className="tremor-btn-primary"
              >
                {submitting ? 'Mengunggah...' : 'Simpan & Ajukan Approval'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
