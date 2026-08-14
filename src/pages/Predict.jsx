import { useEffect, useState } from 'react'
import Papa from 'papaparse'
import { supabase, logAudit } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { deriveSessionKey, aesDecryptJSON, sha256Hex } from '../lib/crypto'
import { predictProba, dot } from '../lib/fl/logistic'
import { applyMinMax } from '../lib/dataset'
import { ALGORITHMS } from '../lib/fl/algorithms'
import EncryptionBadge from '../components/EncryptionBadge'

export default function Predict() {
  const { user } = useAuth()
  const [experiments, setExperiments] = useState([])
  const [expId, setExpId] = useState('')
  const [modelPayload, setModelPayload] = useState(null)
  const [decrypting, setDecrypting] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({})
  const [result, setResult] = useState(null)
  const [batchResults, setBatchResults] = useState(null)

  useEffect(() => {
    supabase.from('experiments').select('*, models(id)').eq('status', 'completed').eq('user_id', user.id)
      .order('created_at', { ascending: false }).then(({ data }) => {
        const withModel = (data || []).filter((e) => e.models?.length)
        setExperiments(withModel)
        if (withModel.length) setExpId(withModel[0].id)
      })
  }, [user])

  useEffect(() => {
    if (!expId) return
    ;(async () => {
      setDecrypting(true); setError(''); setModelPayload(null); setResult(null); setBatchResults(null)
      try {
        const { data: model, error: mErr } = await supabase.from('models').select('*').eq('experiment_id', expId).order('version', { ascending: false }).limit(1).single()
        if (mErr) throw mErr
        const key = await deriveSessionKey(`${user.id}:${expId}`)
        const payload = await aesDecryptJSON(key, model.encrypted_weights, model.iv)
        setModelPayload(payload)
        setForm(Object.fromEntries(payload.featureCols.map((c) => [c, ''])))
      } catch (e) {
        setError('Could not decrypt this model: ' + e.message)
      } finally {
        setDecrypting(false)
      }
    })()
  }, [expId])

  const scoreRow = (row) => {
    const normed = applyMinMax(row, modelPayload.featureCols, modelPayload.normStats)
    const x = modelPayload.featureCols.map((c) => normed[c])
    const raw = dot(modelPayload.weights.w, x) + modelPayload.weights.b
    const { A, B } = modelPayload.platt
    const confidence = 1 / (1 + Math.exp(A * raw + B))
    const output = predictProba(modelPayload.weights, x) >= 0.5 ? 1 : 0
    return { output, confidence }
  }

  const submitSingle = async (e) => {
    e.preventDefault()
    const row = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, Number(v)]))
    const { output, confidence } = scoreRow(row)
    setResult({ output, confidence })
    const { data: model } = await supabase.from('models').select('id').eq('experiment_id', expId).limit(1).single()
    const inputHash = await sha256Hex(JSON.stringify(row))
    await supabase.from('predictions').insert({ model_id: model.id, user_id: user.id, input_hash: inputHash, input: row, output, confidence })
    await logAudit('predict_single', expId, { output })
  }

  const submitBatch = (file) => {
    Papa.parse(file, {
      header: true, dynamicTyping: true, skipEmptyLines: true,
      complete: async (res) => {
        const rows = res.data.filter((r) => modelPayload.featureCols.every((c) => r[c] !== undefined))
        const scored = rows.map((r) => ({ ...r, ...scoreRow(r) }))
        setBatchResults(scored)
        const { data: model } = await supabase.from('models').select('id').eq('experiment_id', expId).limit(1).single()
        const inserts = await Promise.all(scored.map(async (r) => ({
          model_id: model.id, user_id: user.id,
          input_hash: await sha256Hex(JSON.stringify(r)),
          input: Object.fromEntries(modelPayload.featureCols.map((c) => [c, r[c]])),
          output: r.output, confidence: r.confidence,
        })))
        await supabase.from('predictions').insert(inserts)
        await logAudit('predict_batch', expId, { count: scored.length })
      },
    })
  }

  const exportCsv = () => {
    if (!batchResults) return
    const csv = Papa.unparse(batchResults)
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'predictions.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold mb-1">Predict</h1>
        <p className="text-mist-500 text-sm">Weights are decrypted client-side, in memory only, for the duration of this page.</p>
      </div>

      {experiments.length === 0 ? (
        <div className="panel p-10 text-center text-sm text-mist-500">No trained models yet. Run a training job first.</div>
      ) : (
        <>
          <div className="panel p-6">
            <label className="label block mb-1.5">Model</label>
            <select className="input max-w-md" value={expId} onChange={(e) => setExpId(e.target.value)}>
              {experiments.map((e) => (
                <option key={e.id} value={e.id}>{ALGORITHMS[e.algorithm]?.label} — {new Date(e.created_at).toLocaleString()}</option>
              ))}
            </select>
            <div className="mt-3"><EncryptionBadge active={!!modelPayload} label={decrypting ? 'decrypting…' : 'decrypted in-memory'} /></div>
            {error && <div className="text-sm text-rose-400 mt-3">{error}</div>}
          </div>

          {modelPayload && (
            <div className="grid lg:grid-cols-2 gap-6">
              <div className="panel p-6">
                <h2 className="text-base font-semibold mb-4">Single prediction</h2>
                <form onSubmit={submitSingle} className="space-y-3">
                  {modelPayload.featureCols.map((c) => (
                    <div key={c}>
                      <label className="label block mb-1">{c}</label>
                      <input required type="number" step="any" className="input" value={form[c]} onChange={(ev) => setForm({ ...form, [c]: ev.target.value })} />
                    </div>
                  ))}
                  <button className="btn-primary w-full" type="submit">Predict</button>
                </form>
                {result && (
                  <div className="mt-4 p-4 rounded-xl border border-signal-500/30 bg-signal-500/10">
                    <div className="text-xs uppercase tracking-wider text-mist-500">Prediction</div>
                    <div className="text-2xl font-display font-semibold mt-1">Class {result.output}</div>
                    <div className="text-sm text-mist-500 mt-1">Confidence: {(result.confidence * 100).toFixed(1)}%</div>
                  </div>
                )}
              </div>

              <div className="panel p-6">
                <h2 className="text-base font-semibold mb-2">Batch prediction</h2>
                <p className="text-sm text-mist-500 mb-4">Upload a CSV with columns: {modelPayload.featureCols.join(', ')}</p>
                <label className="btn-ghost cursor-pointer inline-flex">
                  Choose CSV
                  <input type="file" accept=".csv" className="hidden" onChange={(e) => submitBatch(e.target.files[0])} />
                </label>
                {batchResults && (
                  <div className="mt-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs text-mist-500">{batchResults.length} rows scored</span>
                      <button onClick={exportCsv} className="text-xs text-signal-400 hover:text-signal-300">Export CSV →</button>
                    </div>
                    <div className="max-h-64 overflow-y-auto scrollbar-thin">
                      <table className="data-table">
                        <thead><tr><th>#</th><th>Output</th><th>Confidence</th></tr></thead>
                        <tbody>
                          {batchResults.slice(0, 50).map((r, i) => (
                            <tr key={i}><td>{i + 1}</td><td>{r.output}</td><td>{(r.confidence * 100).toFixed(1)}%</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
