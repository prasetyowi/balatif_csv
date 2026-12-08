import React, { useEffect, useRef, useState } from 'react';
import { Camera, Image as ImageIcon, Tablet, Thermometer, Upload, X } from 'lucide-react';
import { apiFetch, apiFetchBlobUrl } from '../../lib/api';
import { formatDateTime } from '../../lib/datetime';
import {
  compressHmiPhoto,
  computeBlobSha256,
  enqueuePendingSync,
  generateClientUuid,
  getCachedProductionBundle,
} from '../../lib/offlineDb';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { ProductionStatusBar } from '../../components/ProductionStatusBar';
import { SearchableSelect } from '../../components/SearchableSelect';
import { useAuth } from '../../context/AuthContext';

export const ManualLogbookPage: React.FC = () => {
  const { user, can } = useAuth();
  const [machines, setMachines] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [totalLogs, setTotalLogs] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('recorded_at');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [tableLoading, setTableLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [form, setForm] = useState({
    batch_no: '',
    product_id: '',
    machine_id: '',
    shift: 'SHIFT_1',
    inlet_temp_c: '',
    outlet_temp_c: '',
    rpm: '',
    set_hz: '',
    time_set_min: '',
    run_time_min: '',
    line_clearance_verified: false,
    spray_pressure_bar: '',
    notes: '',
  });
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoSha256, setPhotoSha256] = useState<string | null>(null);
  const [photoFilename, setPhotoFilename] = useState('');
  const [photoSizeKb, setPhotoSizeKb] = useState(0);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const closeCamera = () => {
    stopCameraStream();
    setCameraOpen(false);
    setCameraError('');
  };

  const openCamera = async () => {
    setCameraError('');
    setError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('Browser atau konteks saat ini tidak mendukung akses kamera langsung. Gunakan tombol Unggah File.');
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => undefined);
        }
      }, 30);
    } catch (err) {
      setError(
        `Gagal mengakses kamera (${(err as Error).message}). Pastikan izin kamera di browser diizinkan atau gunakan Unggah File.`
      );
    }
  };

  const captureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('Kamera belum siap, tunggu beberapa saat.');
      return;
    }
    const maxWidth = 1280;
    let w = video.videoWidth;
    let h = video.videoHeight;
    if (w > maxWidth) {
      h = Math.round((h * maxWidth) / w);
      w = maxWidth;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);

    const toJpegBlob = (q: number) =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Gagal menangkap foto kamera'))),
          'image/jpeg',
          q
        );
      });

    let blob = await toJpegBlob(0.75);
    if (blob.size > 280 * 1024) {
      blob = await toJpegBlob(0.6);
    }
    const sha256 = await computeBlobSha256(blob);
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });

    setPhotoBlob(blob);
    setPhotoSha256(sha256);
    setPhotoBase64(dataUrl);
    setPhotoFilename(`hmi_cam_${Date.now()}.jpg`);
    setPhotoSizeKb(Math.round(blob.size / 1024));
    closeCamera();
  };

  useEffect(() => {
    return () => stopCameraStream();
  }, []);

  const loadLogs = async (
    nextPage = page,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setError('');
    setTableLoading(true);
    try {
      const sTerm = overrideSearch !== undefined ? overrideSearch : search;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : sortBy;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : sortDir;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (sTerm.trim()) p.set('search', sTerm.trim());
      const bRes = await apiFetch<{
        data: any[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/production/batches?${p.toString()}`);
      setLogs(bRes.data);
      setTotalLogs(Number(bRes.total ?? bRes.data.length));
      setPage(Number(bRes.page ?? nextPage));
      setTotalPages(Number(bRes.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTableLoading(false);
    }
  };

  const loadData = async () => {
    setError('');
    await Promise.all([
      loadLogs(1),
      apiFetch<{ data: any[] }>('/api/machines?area=PRODUKSI&limit=20')
        .then((mRes) => {
          setMachines(mRes.data);
          if (!form.machine_id && mRes.data[0]) {
            setForm((prev) => ({ ...prev, machine_id: String(mRes.data[0].mst_machines_id) }));
          }
        })
        .catch(async () => {
          const cached = await getCachedProductionBundle();
          if (cached?.machines?.length) {
            setMachines(cached.machines);
            if (!form.machine_id) {
              setForm((prev) => ({ ...prev, machine_id: String(cached.machines[0].mst_machines_id) }));
            }
          }
        }),
      apiFetch<{ data: any[] }>('/api/production/products?approved_only=true&limit=20')
        .then((pRes) => {
          setProducts(pRes.data);
          if (!form.product_id && pRes.data[0]) {
            setForm((prev) => ({ ...prev, product_id: String(pRes.data[0].mst_products_id) }));
          }
        })
        .catch(async () => {
          const cached = await getCachedProductionBundle();
          if (cached?.products?.length) {
            setProducts(cached.products);
            if (!form.product_id) {
              setForm((prev) => ({ ...prev, product_id: String(cached.products[0].mst_products_id) }));
            }
          }
        }),
    ]);
  };

  useEffect(() => {
    loadData();
    const onSynced = () => loadLogs(1);
    window.addEventListener('balatif:offline-synced', onSynced);
    return () => window.removeEventListener('balatif:offline-synced', onSynced);
  }, []);

  const selectedMachine = machines.find((m) => String(m.mst_machines_id) === form.machine_id);
  const selectedControlMode = String(selectedMachine?.control_mode || 'MANUAL').toUpperCase();

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const comp = await compressHmiPhoto(file);
      setPhotoBlob(comp.blob);
      setPhotoSha256(comp.photoSha256);
      setPhotoBase64(comp.base64);
      setPhotoFilename(comp.filename);
      setPhotoSizeKb(Math.round(comp.sizeBytes / 1024));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const clientUuid = generateClientUuid();
    const payload = {
      client_uuid: clientUuid,
      batch_no: form.batch_no,
      product_id: form.product_id,
      machine_id: form.machine_id,
      shift: form.shift,
      inlet_temp_c: form.inlet_temp_c ? Number(form.inlet_temp_c) : null,
      outlet_temp_c: form.outlet_temp_c ? Number(form.outlet_temp_c) : null,
      rpm: form.rpm ? Number(form.rpm) : null,
      set_hz: form.set_hz ? Number(form.set_hz) : null,
      time_set_min: form.time_set_min ? Math.round(Number(form.time_set_min)) : null,
      run_time_min: form.run_time_min ? Math.round(Number(form.run_time_min)) : null,
      line_clearance_verified: form.line_clearance_verified,
      manual_params_json: form.spray_pressure_bar
        ? { spray_pressure_bar: Number(form.spray_pressure_bar) }
        : null,
      investigation_notes: form.notes || null,
      hmi_photo_base64: photoBase64,
      hmi_photo_filename: photoFilename || null,
      hmi_photo_sha256: photoSha256 || null,
      offline_recorded_at: !navigator.onLine ? new Date().toISOString() : null,
    };

    const resetFormFields = () => {
      setForm((prev) => ({
        ...prev,
        batch_no: '',
        inlet_temp_c: '',
        outlet_temp_c: '',
        rpm: '',
        set_hz: '',
        time_set_min: '',
        run_time_min: '',
        line_clearance_verified: false,
        notes: '',
      }));
      setPhotoBase64(null);
      setPhotoBlob(null);
      setPhotoSha256(null);
      setPhotoFilename('');
      setPhotoSizeKb(0);
    };

    const syncOpts = {
      actor_username: user?.username || 'operator',
      photo_blob: photoBlob,
      photo_sha256: photoSha256,
    };

    if (!navigator.onLine) {
      await enqueuePendingSync(
        'MANUAL_LOGBOOK',
        '/api/production/manual-logbook',
        payload,
        clientUuid,
        syncOpts
      );
      setMessage(
        `Mode Offline: Logbook Batch ${form.batch_no.toUpperCase()} disimpan ke IndexedDB (antrean PENDING_SYNC, akan sinkron otomatis saat online).`
      );
      resetFormFields();
      return;
    }

    try {
      const res = await apiFetch<{ hmi_photo_sha256?: string | null }>('/api/production/manual-logbook', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMessage(
        `Logbook digital Batch ${form.batch_no.toUpperCase()} (${selectedControlMode}) tersimpan${
          res.hmi_photo_sha256 ? ` • SHA-256 Foto: ${res.hmi_photo_sha256.slice(0, 12)}...` : '.'
        }`
      );
      resetFormFields();
      loadData();
    } catch (err) {
      if (err instanceof TypeError && /fetch|network/i.test(err.message)) {
        await enqueuePendingSync(
          'MANUAL_LOGBOOK',
          '/api/production/manual-logbook',
          payload,
          clientUuid,
          syncOpts
        );
        setMessage(
          `Jaringan terputus: Logbook Batch ${form.batch_no.toUpperCase()} diamankan ke IndexedDB (PENDING_SYNC).`
        );
        resetFormFields();
        return;
      }
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <ProductionStatusBar />
      <div>
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
          <Tablet className="w-5 h-5 text-blue-700" />
          Digital Logbook Mesin Manual (Ramah Tablet Lantai Produksi)
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Pencatatan parameter mesin non-HMI (Coating Film kenop RPM manual, FBD, Pencampuran,
          Cetak Manual).
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {can('PROD_MANUAL_LOGBOOK', 'create') && (
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Thermometer className="w-4 h-4 text-blue-700" />
                Catat Parameter Mesin Manual
              </h2>
              <span className="text-xs text-slate-500">Op: {user?.username}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  No. Batch *
                </label>
                <input
                  required
                  value={form.batch_no}
                  onChange={(e) => setForm({ ...form, batch_no: e.target.value })}
                  placeholder="B261205"
                  className="w-full px-3.5 py-3 rounded-xl border border-slate-300 text-base uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Shift</label>
                <SearchableSelect
                  value={form.shift}
                  options={[
                    { value: 'SHIFT_1', label: 'Shift 1' },
                    { value: 'SHIFT_2', label: 'Shift 2' },
                    { value: 'SHIFT_3', label: 'Shift 3' },
                  ]}
                  onChange={(val) => setForm({ ...form, shift: val })}
                  triggerClassName="py-3 rounded-xl text-base"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mesin Produksi ({selectedControlMode}) *
              </label>
              <SearchableSelect
                required
                value={form.machine_id}
                searchPlaceholder="Cari kode / nama mesin..."
                options={machines.map((m) => ({
                  value: m.mst_machines_id,
                  label: `${m.machine_code} — ${m.machine_name}`,
                  sublabel: `${m.control_mode} • ${m.brand_model}`,
                }))}
                onSearch={async (q) => {
                  const res = await apiFetch<{ data: any[] }>(
                    `/api/machines?area=PRODUKSI&limit=10&search=${encodeURIComponent(q)}`
                  );
                  return res.data.map((m) => ({
                    value: m.mst_machines_id,
                    label: `${m.machine_code} — ${m.machine_name}`,
                    sublabel: `${m.control_mode} • ${m.brand_model}`,
                  }));
                }}
                onChange={(val) => setForm({ ...form, machine_id: val })}
                triggerClassName="py-3 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Produk *</label>
              <SearchableSelect
                required
                value={form.product_id}
                searchPlaceholder="Cari kode / nama produk..."
                options={products.map((p) => ({
                  value: p.mst_products_id,
                  label: `${p.product_code} — ${p.product_name}`,
                  sublabel: p.dosage_form,
                }))}
                onSearch={async (q) => {
                  const res = await apiFetch<{ data: any[] }>(
                    `/api/production/products?limit=10&search=${encodeURIComponent(q)}`
                  );
                  return res.data.map((p) => ({
                    value: p.mst_products_id,
                    label: `${p.product_code} — ${p.product_name}`,
                    sublabel: p.dosage_form,
                  }));
                }}
                onChange={(val) => setForm({ ...form, product_id: val })}
                triggerClassName="py-3 rounded-xl text-sm"
              />
            </div>

            {selectedControlMode === 'HMI_BASIC' ? (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    SET HZ
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.set_hz}
                    onChange={(e) => setForm({ ...form, set_hz: e.target.value })}
                    placeholder="40.0"
                    className="w-full px-3 py-3 rounded-xl border border-slate-300 text-base tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Time SET (mnt)
                  </label>
                  <input
                    type="number"
                    step="1"
                    value={form.time_set_min}
                    onChange={(e) => setForm({ ...form, time_set_min: e.target.value })}
                    placeholder="20"
                    className="w-full px-3 py-3 rounded-xl border border-slate-300 text-base tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    RUN Time (mnt)
                  </label>
                  <input
                    type="number"
                    step="1"
                    value={form.run_time_min}
                    onChange={(e) => setForm({ ...form, run_time_min: e.target.value })}
                    placeholder="20"
                    className="w-full px-3 py-3 rounded-xl border border-slate-300 text-base tabular-nums"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Inlet (°C)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.inlet_temp_c}
                    onChange={(e) => setForm({ ...form, inlet_temp_c: e.target.value })}
                    placeholder="62.5"
                    className="w-full px-3 py-3 rounded-xl border border-slate-300 text-base tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Outlet (°C)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.outlet_temp_c}
                    onChange={(e) => setForm({ ...form, outlet_temp_c: e.target.value })}
                    placeholder="44.0"
                    className="w-full px-3 py-3 rounded-xl border border-slate-300 text-base tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">RPM</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.rpm}
                    onChange={(e) => setForm({ ...form, rpm: e.target.value })}
                    placeholder="12.0"
                    className="w-full px-3 py-3 rounded-xl border border-slate-300 text-base tabular-nums"
                  />
                </div>
              </div>
            )}

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.line_clearance_verified}
                  onChange={(e) => setForm({ ...form, line_clearance_verified: e.target.checked })}
                  className="rounded border-slate-300"
                />
                Line Clearance / Kebersihan Ruang & Mesin Terverifikasi
              </label>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Foto Layar HMI / Panel (Kompresi Otomatis JPEG ≤1280px)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={openCamera}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold shadow-sm"
                  >
                    <Camera className="w-4 h-4" />
                    Buka Kamera
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer">
                    <Upload className="w-4 h-4 text-slate-600" />
                    <span>Unggah File</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoChange}
                      className="hidden"
                    />
                  </label>
                  {photoBase64 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoBase64(null);
                        setPhotoFilename('');
                        setPhotoSizeKb(0);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-semibold text-red-700 hover:bg-red-50"
                    >
                      <X className="w-3.5 h-3.5" /> Hapus
                    </button>
                  )}
                </div>
                {photoBase64 && (
                  <div className="mt-2 flex items-center gap-2.5 p-2 rounded-lg bg-white border border-slate-200">
                    <img
                      src={photoBase64}
                      alt="Preview Foto HMI"
                      className="w-16 h-12 object-cover rounded border border-slate-200"
                    />
                    <div className="text-[11px] text-slate-600">
                      <div className="font-semibold text-slate-800">{photoFilename}</div>
                      <div>Ukuran terkompresi: {photoSizeKb} KB</div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tekanan Spray / Catatan Tambahan
              </label>
              <input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="mis. Kenop RPM stabil di posisi 12, drum bersih"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>

            <button
              type="submit"
              className="w-full py-3.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-base font-bold shadow"
            >
              Simpan Logbook Digital
            </button>
          </form>
        )}

        <div
          className={`bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto ${
            can('PROD_MANUAL_LOGBOOK', 'create') ? 'lg:col-span-7' : 'lg:col-span-12'
          }`}
        >
          <div className="p-4 border-b border-slate-200 font-bold text-sm text-slate-800">
            Riwayat Logbook Mesin Manual ({totalLogs})
          </div>
          <DataTableToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Ketik Batch No, Produk, Mesin, Operator lalu klik Cari..."
            sortBy={sortBy}
            onSortByChange={setSortBy}
            sortOptions={[
              { value: 'recorded_at', label: 'Urut: Waktu Catat' },
              { value: 'batch_no', label: 'Urut: Batch No' },
              { value: 'product_name', label: 'Urut: Produk' },
              { value: 'machine_code', label: 'Urut: Mesin' },
              { value: 'operator_name', label: 'Urut: Operator' },
            ]}
            sortDir={sortDir}
            onSortDirChange={setSortDir}
            onSubmit={() => loadLogs(1)}
            onReset={() => {
              setSearch('');
              setSortBy('recorded_at');
              setSortDir('DESC');
              setPage(1);
              loadLogs(1, '', 'recorded_at', 'DESC');
            }}
            loading={tableLoading}
            shownCount={logs.length}
            totalCount={totalLogs}
            page={page}
            totalPages={totalPages}
            onPageChange={(nextPage) => loadLogs(nextPage)}
            limit={50}
          />
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b text-slate-600 uppercase">
                <th className="py-2.5 px-3">Waktu (WIB)</th>
                <th className="py-2.5 px-3">Batch & Produk</th>
                <th className="py-2.5 px-3">Mesin</th>
                <th className="py-2.5 px-3">Parameter & Foto HMI</th>
                <th className="py-2.5 px-3">Operator</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.prod_batches_id}>
                  <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                    {formatDateTime(l.recorded_at)}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-bold">{l.batch_no}</div>
                    <div className="text-slate-500">{l.product_name}</div>
                  </td>
                  <td className="py-2.5 px-3 font-semibold">
                    <div>{l.machine_code}</div>
                    <div className="text-[10px] text-slate-400">{l.control_mode}</div>
                  </td>
                  <td className="py-2.5 px-3 tabular-nums">
                    {l.set_hz !== null && l.set_hz !== undefined ? (
                      <div>
                        {l.set_hz} Hz • Set {l.time_set_min ?? '-'}m • Run {l.run_time_min ?? '-'}m
                      </div>
                    ) : (
                      <div>
                        {l.inlet_temp_c ?? '-'}°C / {l.outlet_temp_c ?? '-'}°C / {l.rpm ?? '-'} RPM
                      </div>
                    )}
                    {l.hmi_photo_path && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const url = await apiFetchBlobUrl(`/api/production/batches/${l.prod_batches_id}/photo`);
                            setPreviewTitle(`Foto HMI Batch ${l.batch_no} (${l.machine_code})`);
                            setPreviewPhotoUrl(url);
                          } catch (err) {
                            setError((err as Error).message);
                          }
                        }}
                        className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold"
                      >
                        <ImageIcon className="w-3 h-3" /> Foto HMI
                      </button>
                    )}
                  </td>
                  <td className="py-2.5 px-3">{l.operator_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {cameraOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b flex items-center justify-between bg-slate-50">
              <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-blue-700" />
                Ambil Foto Layar HMI / Panel
              </div>
              <button
                type="button"
                onClick={closeCamera}
                className="p-1 rounded-lg hover:bg-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3 bg-slate-950">
              {cameraError && (
                <div className="p-2 rounded bg-red-900/60 text-red-100 text-xs">{cameraError}</div>
              )}
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full max-h-[60vh] rounded-lg bg-black object-contain"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeCamera}
                  className="px-4 py-2 rounded-lg border border-slate-600 text-slate-200 text-xs font-semibold"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={captureFromCamera}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                >
                  <Camera className="w-4 h-4" /> Ambil Foto
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {previewPhotoUrl && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b flex items-center justify-between bg-slate-50">
              <div className="text-sm font-bold text-slate-900">{previewTitle}</div>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewPhotoUrl);
                  setPreviewPhotoUrl(null);
                }}
                className="p-1 rounded-lg hover:bg-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 flex justify-center bg-slate-100">
              <img src={previewPhotoUrl} alt={previewTitle} className="max-h-[70vh] rounded-lg" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
