import { useEffect, useState } from 'react'
import { supabase, logAudit } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { generateSyntheticDataset, parseCsvFile, profileColumns } from '../lib/dataset'

export default function Datasets() {
  const { user } = useAuth()
  const [datasets, setDatasets] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')

  const load = async () => {
    setLoading(true)
    const { data } = await supabase.from('datasets').select('*').order('created_at', { ascending: false })
    setDatasets(data || [])
    setLoading(false)
  }

  useEffect(() => { load() }, [user])

  const uploadJson = async (name, obj) => {
    const path = `${user.id}/${Date.now()}_${name}`
    const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' })
    const { error: upErr } = await supabase.storage.from('datasets').upload(path, blob, { contentType: 'application/json' })
    if (upErr) throw upErr
    return path
  }

  const saveDataset = async ({ filename, cols, rows, labelCol, isSynthetic, storagePath }) => {
    const profile = profileColumns(cols, rows)
    const { error: err } = await supabase.from('datasets').insert({
      user_id: user.id,
      filename,
      storage_path: storagePath || null,
      cols: profile,
      label_col: labelCol,
      rows_count: rows.length,
      is_synthetic: isSynthetic,
    })
    if (err) throw err
    await logAudit('dataset_upload', filename, { rows: rows.length, synthetic: isSynthetic })
  }

  const handleSynthetic = async () => {
    setBusy(true); setError('')
    try {
      const ds = generateSyntheticDataset(600, 5, Date.now() % 10000)
      const filename = `synthetic_demo_${Date.now()}.json`
      setPreview({ filename, ...ds, rowsSample: ds.rows.slice(0, 8) })
      const path = await uploadJson(filename, ds)
      await saveDataset({ filename, cols: ds.cols, rows: ds.rows, labelCol: ds.labelCol, isSynthetic: true, storagePath: path })
      sessionStorage.setItem('fedshield:lastDataset', JSON.stringify(ds))
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const handleFile = async (file) => {
    if (!file) return
    setBusy(true); setError('')
    try {
      const { cols, rows } = await parseCsvFile(file)
      const cleanRows = rows.filter((r) => cols.every((c) => r[c] !== undefined))
      const labelCol = cols.includes('label') ? 'label' : cols[cols.length - 1]
      const path = `${user.id}/${Date.now()}_${file.name}`
      const { error: upErr } = await supabase.storage.from('datasets').upload(path, file, { contentType: 'text/csv' })
      if (upErr) throw upErr
      setPreview({ filename: file.name, cols, rows: cleanRows, labelCol, rowsSample: cleanRows.slice(0, 8) })
      await saveDataset({ filename: file.name, cols, rows: cleanRows, labelCol, isSynthetic: false, storagePath: path })
      sessionStorage.setItem('fedshield:lastDataset', JSON.stringify({ cols, rows: cleanRows, labelCol }))
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const removeDataset = async (ds) => {
    if (ds.storage_path) await supabase.storage.from('datasets').remove([ds.storage_path])
    await supabase.from('datasets').delete().eq('id', ds.id)
    await logAudit('dataset_delete', ds.filename)
    load()
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold mb-1">Datasets</h1>
        <p className="text-mist-500 text-sm">Upload a labeled CSV or generate a synthetic binary-classification dataset to get started immediately.</p>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="panel p-6">
          <div className="label mb-2">Upload CSV</div>
          <p className="text-sm text-mist-500 mb-4">Stored in Supabase Storage under your user folder — signed, auth-only access.</p>
          <label className="btn-ghost cursor-pointer inline-flex">
            {busy ? 'Uploading…' : 'Choose file'}
            <input type="file" accept=".csv" className="hidden" disabled={busy} onChange={(e) => handleFile(e.target.files[0])} />
          </label>
        </div>
        <div className="panel p-6">
          <div className="label mb-2">Synthetic demo dataset</div>
          <p className="text-sm text-mist-500 mb-4">600 rows, 5 features, balanced binary label — ready for FL training right away.</p>
          <button className="btn-primary" disabled={busy} onClick={handleSynthetic}>
            {busy ? 'Generating…' : 'Generate dataset'}
          </button>
        </div>
      </div>

      {error && <div className="text-sm text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2">{error}</div>}

      {preview && (
        <div className="panel p-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold text-sm">Preview — {preview.filename}</h3>
            <span className="text-xs text-mist-500 font-mono">{preview.rows.length} rows × {preview.cols.length} cols</span>
          </div>
          <div className="overflow-x-auto scrollbar-thin">
            <table className="data-table">
              <thead><tr>{preview.cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>
                {preview.rowsSample.map((r, i) => (
                  <tr key={i}>{preview.cols.map((c) => <td key={c} className="font-mono">{String(r[c])}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="panel p-6">
        <h2 className="text-base font-semibold mb-4">Your datasets</h2>
        {loading ? (
          <div className="text-sm text-mist-500">Loading…</div>
        ) : datasets.length === 0 ? (
          <div className="text-sm text-mist-500 text-center py-8">No datasets yet.</div>
        ) : (
          <table className="data-table">
            <thead><tr><th>Filename</th><th>Rows</th><th>Columns</th><th>Label</th><th>Type</th><th></th></tr></thead>
            <tbody>
              {datasets.map((d) => (
                <tr key={d.id}>
                  <td className="font-mono">{d.filename}</td>
                  <td>{d.rows_count}</td>
                  <td>{Array.isArray(d.cols) ? d.cols.length : '—'}</td>
                  <td className="font-mono text-signal-400">{d.label_col}</td>
                  <td><span className="badge border-mist-700 text-mist-500">{d.is_synthetic ? 'synthetic' : 'uploaded'}</span></td>
                  <td><button onClick={() => removeDataset(d)} className="text-xs text-rose-400 hover:text-rose-300">delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
