import { useEffect, useMemo, useState } from 'react'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { supabase, logAudit } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { loadDatasetRows, minMaxNormalize, stratifiedSplit, partitionClients } from '../lib/dataset'
import { toXY } from '../lib/fl/logistic'
import { trainCentral, trainFedAvg, trainFedProx, trainScaffold, trainDpSgd, ALGORITHMS } from '../lib/fl/algorithms'
import { classificationReport, rocCurve, plattScale } from '../lib/fl/metrics'
import { dot } from '../lib/fl/logistic'
import { deriveSessionKey, aesEncryptJSON } from '../lib/crypto'
import EncryptionBadge from '../components/EncryptionBadge'

const DEFAULTS = {
  rounds: 25,
  lr: 0.4,
  localEpochs: 3,
  numClients: 4,
  iid: true,
  mu: 0.05,
  clipNorm: 1.0,
  noiseMultiplier: 1.2,
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }

export default function Train() {
  const { user } = useAuth()
  const [datasets, setDatasets] = useState([])
  const [datasetId, setDatasetId] = useState('')
  const [algorithm, setAlgorithm] = useState('fedavg')
  const [cfg, setCfg] = useState(DEFAULTS)
  const [status, setStatus] = useState('idle') // idle | loading | running | done | error
  const [history, setHistory] = useState([])
  const [privacyHistory, setPrivacyHistory] = useState([])
  const [finalReport, setFinalReport] = useState(null)
  const [error, setError] = useState('')
  const [encStatus, setEncStatus] = useState(false)
  const [logLines, setLogLines] = useState([])

  useEffect(() => {
    supabase.from('datasets').select('*').order('created_at', { ascending: false }).then(({ data }) => {
      setDatasets(data || [])
      if (data?.length && !datasetId) setDatasetId(data[0].id)
    })
  }, [user])

  const algoMeta = ALGORITHMS[algorithm]
  const log = (line) => setLogLines((l) => [...l.slice(-6), line])

  const run = async () => {
    setStatus('loading'); setError(''); setHistory([]); setPrivacyHistory([]); setFinalReport(null); setEncStatus(false); setLogLines([])
    try {
      const dsRow = datasets.find((d) => d.id === datasetId)
      if (!dsRow) throw new Error('Select a dataset first')
      log(`Loading dataset ${dsRow.filename}…`)
      const { rows, labelCol } = await loadDatasetRows(dsRow)
      const featureCols = Object.keys(rows[0]).filter((c) => c !== labelCol)

      log('Min-max normalizing features…')
      const { rows: normRows, stats: normStats } = minMaxNormalize(rows, featureCols)
      const runSeed = Math.floor(Math.random() * 99999)
      const { train, val, test } = stratifiedSplit(normRows, labelCol, runSeed)
      log(`Split: ${train.length} train / ${val.length} val / ${test.length} test`)

      const { X: valX, y: valY } = toXY(val, featureCols, labelCol)
      const { X: testX, y: testY } = toXY(test, featureCols, labelCol)

      // Create the experiment row up front so live rounds can stream to it
      const expConfig = { ...cfg, runSeed }
      const { data: exp, error: expErr } = await supabase.from('experiments').insert({
        user_id: user.id, dataset_id: dsRow.id, algorithm, status: 'running', config: expConfig,
      }).select().single()
      if (expErr) throw expErr
      await logAudit('experiment_start', algorithm, { dataset: dsRow.filename })

      setStatus('running')
      const onRound = async (r) => {
        setHistory((h) => [...h, { round: r.round, loss: +r.loss.toFixed(4), accuracy: +r.accuracy.toFixed(4) }])
        if (r.epsilon !== undefined) {
          setPrivacyHistory((p) => [...p, { round: r.round, epsilon: +r.epsilon.toFixed(3) }])
          await supabase.from('privacy_budget').insert({ experiment_id: exp.id, round_num: r.round, epsilon: r.epsilon, delta: r.delta })
        }
        await supabase.from('rounds').insert({ experiment_id: exp.id, round_num: r.round, loss: r.loss, accuracy: r.accuracy })
        await sleep(15) // yield to the render loop for a live feel
      }

      log(`Running ${algoMeta.label} for ${cfg.rounds} rounds…`)
      let result
      if (algorithm === 'central') {
        const { X, y } = toXY(train, featureCols, labelCol)
        result = await trainCentral({ X, y, valX, valY, rounds: cfg.rounds, lr: cfg.lr, onRound })
      } else if (algorithm === 'dpsgd') {
        const { X, y } = toXY(train, featureCols, labelCol)
        result = await trainDpSgd({ X, y, valX, valY, rounds: cfg.rounds, lr: cfg.lr, clipNorm: cfg.clipNorm, noiseMultiplier: cfg.noiseMultiplier, onRound })
      } else {
        const clientRows = partitionClients(train, labelCol, cfg.numClients, cfg.iid, runSeed)
        const clients = clientRows.map((rs) => { const { X, y } = toXY(rs, featureCols, labelCol); return { X, y } })
        const args = { clients, valX, valY, rounds: cfg.rounds, localEpochs: cfg.localEpochs, lr: cfg.lr, onRound }
        if (algorithm === 'fedavg') result = await trainFedAvg(args)
        else if (algorithm === 'fedprox') result = await trainFedProx({ ...args, mu: cfg.mu })
        else if (algorithm === 'scaffold') result = await trainScaffold(args)
      }

      log('Evaluating on held-out test set…')
      const report = classificationReport(result.weights, testX, testY)
      const roc = rocCurve(result.weights, testX, testY)
      setFinalReport({ ...report, auc: roc.auc, roc: roc.points })

      await supabase.from('metrics').insert({
        experiment_id: exp.id, model_label: algorithm,
        accuracy: report.accuracy, f1: report.f1, auc: roc.auc, precision_score: report.precision, recall: report.recall,
      })

      log('Calibrating confidence (Platt scaling)…')
      const rawScores = valX.map((x) => dot(result.weights.w, x) + result.weights.b)
      const platt = plattScale(rawScores, valY)

      log('Encrypting model weights (AES-256-GCM)…')
      const aesKey = await deriveSessionKey(`${user.id}:${exp.id}`)
      const { ciphertext_b64, iv_b64 } = await aesEncryptJSON(aesKey, {
        weights: result.weights, featureCols, labelCol, normStats, platt: { A: platt.A, B: platt.B },
      })
      await supabase.from('models').insert({ experiment_id: exp.id, encrypted_weights: ciphertext_b64, iv: iv_b64, version: 1 })
      setEncStatus(true)

      await supabase.from('experiments').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('id', exp.id)
      await logAudit('experiment_complete', algorithm, { accuracy: report.accuracy })
      log('Done.')
      setStatus('done')
    } catch (e) {
      console.error(e)
      setError(e.message || String(e))
      setStatus('error')
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold mb-1">Train</h1>
        <p className="text-mist-500 text-sm">Configure an algorithm, simulate clients in your browser, and watch encrypted rounds land in Supabase live.</p>
      </div>

      <div className="grid lg:grid-cols-[340px_1fr] gap-6">
        <div className="panel p-6 space-y-5 h-fit">
          <div>
            <label className="label block mb-1.5">Dataset</label>
            <select className="input" value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
              {datasets.length === 0 && <option value="">No datasets — upload one first</option>}
              {datasets.map((d) => <option key={d.id} value={d.id}>{d.filename} ({d.rows_count} rows)</option>)}
            </select>
          </div>

          <div>
            <label className="label block mb-1.5">Algorithm</label>
            <div className="grid grid-cols-1 gap-1.5">
              {Object.entries(ALGORITHMS).map(([key, meta]) => (
                <button
                  key={key}
                  onClick={() => setAlgorithm(key)}
                  className={`text-left px-3 py-2 rounded-xl border text-sm transition ${algorithm === key ? 'border-signal-500/50 bg-signal-500/10 text-mist-100' : 'border-ink-600 text-mist-500 hover:border-ink-500'}`}
                >
                  <span className="inline-block h-2 w-2 rounded-full mr-2" style={{ background: meta.color }} />
                  {meta.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <NumField label="Rounds" value={cfg.rounds} onChange={(v) => setCfg({ ...cfg, rounds: v })} min={5} max={100} />
            <NumField label="Learning rate" value={cfg.lr} onChange={(v) => setCfg({ ...cfg, lr: v })} step={0.05} min={0.01} max={2} />
            {algoMeta.needsClients && <NumField label="Clients" value={cfg.numClients} onChange={(v) => setCfg({ ...cfg, numClients: v })} min={2} max={12} />}
            {algoMeta.needsClients && <NumField label="Local epochs" value={cfg.localEpochs} onChange={(v) => setCfg({ ...cfg, localEpochs: v })} min={1} max={10} />}
            {algorithm === 'fedprox' && <NumField label="Proximal μ" value={cfg.mu} onChange={(v) => setCfg({ ...cfg, mu: v })} step={0.01} min={0} max={1} />}
            {algorithm === 'dpsgd' && <NumField label="Clip norm C" value={cfg.clipNorm} onChange={(v) => setCfg({ ...cfg, clipNorm: v })} step={0.1} min={0.1} max={5} />}
            {algorithm === 'dpsgd' && <NumField label="Noise σ" value={cfg.noiseMultiplier} onChange={(v) => setCfg({ ...cfg, noiseMultiplier: v })} step={0.1} min={0.3} max={5} />}
          </div>

          {algoMeta.needsClients && (
            <div>
              <label className="label block mb-1.5">Client data distribution</label>
              <div className="flex gap-2">
                <button onClick={() => setCfg({ ...cfg, iid: true })} className={`flex-1 px-3 py-2 rounded-xl border text-sm ${cfg.iid ? 'border-signal-500/50 bg-signal-500/10' : 'border-ink-600 text-mist-500'}`}>IID</button>
                <button onClick={() => setCfg({ ...cfg, iid: false })} className={`flex-1 px-3 py-2 rounded-xl border text-sm ${!cfg.iid ? 'border-signal-500/50 bg-signal-500/10' : 'border-ink-600 text-mist-500'}`}>Non-IID</button>
              </div>
            </div>
          )}

          <button className="btn-primary w-full" disabled={!datasetId || status === 'loading' || status === 'running'} onClick={run}>
            {status === 'loading' || status === 'running' ? 'Training…' : 'Run training'}
          </button>
          {error && <div className="text-sm text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2">{error}</div>}
        </div>

        <div className="space-y-6">
          <div className="panel p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold">Live training progress</h2>
              <EncryptionBadge active={encStatus} />
            </div>
            {history.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-mist-500 font-mono">
                {status === 'idle' ? 'awaiting run…' : 'initializing…'}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
                  <XAxis dataKey="round" stroke="#4B5566" fontSize={11} />
                  <YAxis stroke="#4B5566" fontSize={11} />
                  <Tooltip contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="loss" stroke="#F0618C" strokeWidth={2} dot={false} name="Loss" />
                  <Line type="monotone" dataKey="accuracy" stroke="#4FE3C1" strokeWidth={2} dot={false} name="Accuracy" />
                </LineChart>
              </ResponsiveContainer>
            )}
            <div className="mt-4 space-y-1 font-mono text-xs text-mist-500 border-t border-ink-700/70 pt-3">
              {logLines.map((l, i) => <div key={i}>› {l}</div>)}
            </div>
          </div>

          {privacyHistory.length > 0 && (
            <div className="panel p-6">
              <h2 className="text-base font-semibold mb-4">Privacy budget (ε) over rounds</h2>
              <ResponsiveContainer width="100%" height={180}>
                <LineChart data={privacyHistory}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
                  <XAxis dataKey="round" stroke="#4B5566" fontSize={11} />
                  <YAxis stroke="#4B5566" fontSize={11} />
                  <Tooltip contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }} />
                  <Line type="monotone" dataKey="epsilon" stroke="#F2A94E" strokeWidth={2} dot={false} name="ε spent" />
                </LineChart>
              </ResponsiveContainer>
              <p className="text-xs text-mist-700 mt-2">Approximate Gaussian-mechanism composition bound for demonstration — not a certified moments-accountant guarantee.</p>
            </div>
          )}

          {finalReport && (
            <div className="panel p-6">
              <h2 className="text-base font-semibold mb-4">Test-set report</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
                <Metric label="Accuracy" value={finalReport.accuracy} />
                <Metric label="Precision" value={finalReport.precision} />
                <Metric label="Recall" value={finalReport.recall} />
                <Metric label="F1" value={finalReport.f1} />
              </div>
              <div className="grid sm:grid-cols-2 gap-6">
                <div>
                  <div className="label mb-2">Confusion matrix</div>
                  <div className="grid grid-cols-2 gap-1.5 text-center text-sm font-mono max-w-[220px]">
                    <div className="bg-cipher-500/15 border border-cipher-500/30 rounded-lg py-3">TP {finalReport.tp}</div>
                    <div className="bg-rose-500/10 border border-rose-500/20 rounded-lg py-3">FP {finalReport.fp}</div>
                    <div className="bg-rose-500/10 border border-rose-500/20 rounded-lg py-3">FN {finalReport.fn}</div>
                    <div className="bg-cipher-500/15 border border-cipher-500/30 rounded-lg py-3">TN {finalReport.tn}</div>
                  </div>
                </div>
                <div>
                  <div className="label mb-2">ROC — AUC {finalReport.auc.toFixed(3)}</div>
                  <ResponsiveContainer width="100%" height={140}>
                    <LineChart data={finalReport.roc}>
                      <XAxis dataKey="fpr" stroke="#4B5566" fontSize={10} domain={[0, 1]} type="number" />
                      <YAxis stroke="#4B5566" fontSize={10} domain={[0, 1]} />
                      <Line type="monotone" dataKey="tpr" stroke="#6C7CFF" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function NumField({ label, value, onChange, step = 1, min, max }) {
  return (
    <div>
      <label className="label block mb-1.5">{label}</label>
      <input type="number" className="input" value={value} step={step} min={min} max={max}
        onChange={(e) => onChange(parseFloat(e.target.value))} />
    </div>
  )
}

function Metric({ label, value }) {
  return (
    <div>
      <div className="label mb-1">{label}</div>
      <div className="font-display text-lg font-semibold text-mist-100">{(value * 100).toFixed(1)}%</div>
    </div>
  )
}
