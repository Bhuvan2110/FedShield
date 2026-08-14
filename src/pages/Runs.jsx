import { useEffect, useState, useMemo } from 'react'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, RadarChart, Radar,
  PolarGrid, PolarAngleAxis, PolarRadiusAxis, Legend
} from 'recharts'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { ALGORITHMS } from '../lib/fl/algorithms'

const STATUS_STYLE = {
  completed: 'border-cipher-500/40 text-cipher-400 bg-cipher-500/10',
  running:   'border-amber-400/40 text-amber-400 bg-amber-400/10',
  failed:    'border-rose-500/40 text-rose-400 bg-rose-500/10',
  pending:   'border-mist-700 text-mist-500',
}

export default function Runs() {
  const { user, isAdmin } = useAuth()
  const [runs, setRuns]       = useState([])
  const [metrics, setMetrics] = useState([])
  const [rounds, setRounds]   = useState({})
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch]   = useState('')
  const [filterAlgo, setFilterAlgo] = useState('all')
  const [sort, setSort]       = useState('newest')

  /* ── fetch runs ── */
  useEffect(() => {
    if (!user) return
    ;(async () => {
      setLoading(true)
      const q = supabase.from('experiments').select('*').order('created_at', { ascending: false })
      const { data } = isAdmin ? await q : await q.eq('user_id', user.id)
      setRuns(data || [])

      if (data?.length) {
        const ids = data.map(e => e.id)
        const { data: m } = await supabase.from('metrics').select('*').in('experiment_id', ids)
        setMetrics(m || [])
      }
      setLoading(false)
    })()
  }, [user, isAdmin])

  /* ── fetch rounds for selected run ── */
  useEffect(() => {
    if (!selected || rounds[selected]) return
    supabase.from('rounds').select('*')
      .eq('experiment_id', selected)
      .order('round_num')
      .then(({ data }) => setRounds(r => ({ ...r, [selected]: data || [] })))
  }, [selected])

  /* ── derived ── */
  const filtered = useMemo(() => {
    let list = [...runs]
    if (filterAlgo !== 'all') list = list.filter(r => r.algorithm === filterAlgo)
    if (search) list = list.filter(r =>
      r.algorithm.includes(search.toLowerCase()) ||
      r.status.includes(search.toLowerCase()) ||
      r.id.includes(search)
    )
    if (sort === 'newest')   list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    if (sort === 'oldest')   list.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    if (sort === 'accuracy') {
      list.sort((a, b) => {
        const ma = metrics.find(m => m.experiment_id === a.id)?.accuracy || 0
        const mb = metrics.find(m => m.experiment_id === b.id)?.accuracy || 0
        return mb - ma
      })
    }
    return list
  }, [runs, filterAlgo, search, sort, metrics])

  const selectedRun     = runs.find(r => r.id === selected)
  const selectedMetrics = metrics.find(m => m.experiment_id === selected)
  const selectedRounds  = rounds[selected] || []

  /* radar data for selected run */
  const radarData = selectedMetrics ? [
    { metric: 'Accuracy',  value: +(selectedMetrics.accuracy  * 100).toFixed(1) },
    { metric: 'F1',        value: +(selectedMetrics.f1        * 100).toFixed(1) },
    { metric: 'AUC',       value: +(selectedMetrics.auc       * 100).toFixed(1) },
    { metric: 'Precision', value: +(selectedMetrics.precision_score * 100).toFixed(1) },
    { metric: 'Recall',    value: +(selectedMetrics.recall    * 100).toFixed(1) },
  ] : []

  /* convergence chart */
  const convData = selectedRounds.map(r => ({
    round: r.round_num,
    loss:     +r.loss.toFixed(4),
    accuracy: +r.accuracy.toFixed(4),
  }))

  /* param comparison table */
  const paramKeys = ['rounds','lr','localEpochs','numClients','mu','clipNorm','noiseMultiplier','iid']

  return (
    <div className="space-y-8">
      {/* header */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <span className="text-signal-400 font-mono text-lg">◎</span>
          <h1 className="text-2xl font-semibold">Run History</h1>
          <span className="badge border-signal-500/30 text-signal-400 bg-signal-500/10 ml-1">MLflow-style</span>
        </div>
        <p className="text-mist-500 text-sm">Every training run tracked automatically — parameters, metrics, convergence curves, and model artifacts.</p>
      </div>

      {/* controls */}
      <div className="flex flex-wrap gap-3 items-center">
        <input
          className="input max-w-xs"
          placeholder="Search run ID or algorithm…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <select className="input w-40" value={filterAlgo} onChange={e => setFilterAlgo(e.target.value)}>
          <option value="all">All algorithms</option>
          {Object.entries(ALGORITHMS).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
        <select className="input w-40" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="accuracy">Best accuracy</option>
        </select>
        <span className="text-xs text-mist-500 ml-auto">{filtered.length} run{filtered.length !== 1 ? 's' : ''}</span>
      </div>

      <div className="grid lg:grid-cols-[360px_1fr] gap-6">
        {/* ── run list ── */}
        <div className="panel p-0 overflow-hidden h-fit">
          {loading ? (
            <div className="p-6 text-sm text-mist-500">Loading runs…</div>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-mist-500">No runs found.</div>
          ) : (
            <div className="divide-y divide-ink-700/60 max-h-[600px] overflow-y-auto scrollbar-thin">
              {filtered.map(run => {
                const m = metrics.find(mm => mm.experiment_id === run.id)
                const isSelected = selected === run.id
                return (
                  <button
                    key={run.id}
                    onClick={() => setSelected(run.id)}
                    className={`w-full text-left px-4 py-3.5 transition ${isSelected ? 'bg-signal-500/10 border-l-2 border-signal-500' : 'hover:bg-ink-800/50 border-l-2 border-transparent'}`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-medium text-sm" style={{ color: ALGORITHMS[run.algorithm]?.color }}>
                        {ALGORITHMS[run.algorithm]?.label || run.algorithm}
                      </span>
                      <span className={`badge text-[10px] ${STATUS_STYLE[run.status] || STATUS_STYLE.pending}`}>
                        {run.status}
                      </span>
                    </div>
                    <div className="flex gap-3 text-xs text-mist-500">
                      <span>Acc: <span className="text-mist-300">{m ? `${(m.accuracy*100).toFixed(1)}%` : '—'}</span></span>
                      <span>F1: <span className="text-mist-300">{m ? m.f1.toFixed(3) : '—'}</span></span>
                      <span>AUC: <span className="text-mist-300">{m ? m.auc.toFixed(3) : '—'}</span></span>
                    </div>
                    <div className="text-[10px] text-mist-700 mt-1 font-mono">{run.id.slice(0,16)}… · {new Date(run.created_at).toLocaleString()}</div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* ── run detail ── */}
        {selectedRun ? (
          <div className="space-y-5">
            {/* meta header */}
            <div className="panel p-5">
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-display font-semibold text-lg" style={{ color: ALGORITHMS[selectedRun.algorithm]?.color }}>
                      {ALGORITHMS[selectedRun.algorithm]?.label}
                    </span>
                    <span className={`badge ${STATUS_STYLE[selectedRun.status] || STATUS_STYLE.pending}`}>{selectedRun.status}</span>
                  </div>
                  <div className="font-mono text-xs text-mist-500">{selectedRun.id}</div>
                  <div className="text-xs text-mist-500 mt-1">
                    Started {new Date(selectedRun.created_at).toLocaleString()}
                    {selectedRun.completed_at && ` · finished ${new Date(selectedRun.completed_at).toLocaleString()}`}
                    {selectedRun.completed_at && ` · duration ${Math.round((new Date(selectedRun.completed_at) - new Date(selectedRun.created_at)) / 1000)}s`}
                  </div>
                </div>
              </div>
            </div>

            {/* metrics + radar */}
            {selectedMetrics && (
              <div className="panel p-5 grid sm:grid-cols-2 gap-6">
                <div>
                  <div className="label mb-3">Test-set metrics</div>
                  <div className="space-y-2">
                    {[
                      { k: 'Accuracy',  v: selectedMetrics.accuracy },
                      { k: 'F1 Score',  v: selectedMetrics.f1 },
                      { k: 'AUC-ROC',   v: selectedMetrics.auc },
                      { k: 'Precision', v: selectedMetrics.precision_score },
                      { k: 'Recall',    v: selectedMetrics.recall },
                    ].map(({ k, v }) => (
                      <div key={k} className="flex items-center gap-3">
                        <span className="text-xs text-mist-500 w-20">{k}</span>
                        <div className="flex-1 h-1.5 rounded-full bg-ink-700">
                          <div className="h-full rounded-full bg-signal-500 transition-all" style={{ width: `${v*100}%` }} />
                        </div>
                        <span className="font-mono text-xs text-mist-100 w-12 text-right">{(v*100).toFixed(1)}%</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="label mb-2">Metric radar</div>
                  <ResponsiveContainer width="100%" height={180}>
                    <RadarChart data={radarData}>
                      <PolarGrid stroke="#1E2A3D" />
                      <PolarAngleAxis dataKey="metric" tick={{ fill: '#7C879A', fontSize: 10 }} />
                      <PolarRadiusAxis domain={[0,100]} tick={false} axisLine={false} />
                      <Radar dataKey="value" stroke="#6C7CFF" fill="#6C7CFF" fillOpacity={0.2} strokeWidth={2} />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* convergence curve */}
            {convData.length > 0 && (
              <div className="panel p-5">
                <div className="label mb-3">Convergence — loss & accuracy per round</div>
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart data={convData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
                    <XAxis dataKey="round" stroke="#4B5566" fontSize={11} />
                    <YAxis stroke="#4B5566" fontSize={11} />
                    <Tooltip contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="loss"     stroke="#F0618C" strokeWidth={2} dot={false} name="Loss" />
                    <Line type="monotone" dataKey="accuracy" stroke="#4FE3C1" strokeWidth={2} dot={false} name="Accuracy" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}

            {/* hyperparameters */}
            <div className="panel p-5">
              <div className="label mb-3">Hyperparameters / config</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {paramKeys.map(k => {
                  const val = selectedRun.config?.[k]
                  if (val === undefined) return null
                  return (
                    <div key={k} className="bg-ink-900 rounded-xl px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wider text-mist-700">{k}</div>
                      <div className="font-mono text-sm text-mist-100 mt-0.5">{String(val)}</div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* param comparison vs all runs */}
            {runs.filter(r => r.id !== selectedRun.id && r.algorithm === selectedRun.algorithm).length > 0 && (
              <div className="panel p-5">
                <div className="label mb-3">Same-algorithm run comparison</div>
                <div className="overflow-x-auto scrollbar-thin">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Run</th>
                        <th>Accuracy</th>
                        <th>F1</th>
                        <th>LR</th>
                        <th>Rounds</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[selectedRun, ...runs.filter(r => r.id !== selectedRun.id && r.algorithm === selectedRun.algorithm)].slice(0, 6).map(r => {
                        const m = metrics.find(mm => mm.experiment_id === r.id)
                        const isCurrent = r.id === selectedRun.id
                        return (
                          <tr key={r.id} className={isCurrent ? 'opacity-100' : 'opacity-60'}>
                            <td className="font-mono text-xs">{isCurrent ? '▶ current' : r.id.slice(0,8)+'…'}</td>
                            <td>{m ? `${(m.accuracy*100).toFixed(1)}%` : '—'}</td>
                            <td>{m ? m.f1.toFixed(3) : '—'}</td>
                            <td className="font-mono">{r.config?.lr ?? '—'}</td>
                            <td className="font-mono">{r.config?.rounds ?? '—'}</td>
                            <td><span className={`badge text-[10px] ${STATUS_STYLE[r.status]}`}>{r.status}</span></td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

          </div>
        ) : (
          <div className="panel p-12 text-center text-sm text-mist-500">
            ← Select a run to see its full detail
          </div>
        )}
      </div>
    </div>
  )
}
