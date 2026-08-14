import { useEffect, useRef, useState } from 'react'
import {
  AreaChart, Area, LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from 'recharts'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { ALGORITHMS } from '../lib/fl/algorithms'

/* ── Gauge component ── */
function Gauge({ value, max, label, color = '#6C7CFF', unit = '' }) {
  const pct = Math.min(value / (max || 1), 1)
  const r = 52, cx = 64, cy = 64
  const circumference = 2 * Math.PI * r
  const arc = circumference * 0.75
  const offset = arc - pct * arc
  const startAngle = 135, endAngle = 45

  return (
    <div className="panel p-5 flex flex-col items-center">
      <svg width={128} height={96} viewBox="0 0 128 128">
        <circle cx={cx} cy={cy} r={r}
          fill="none" stroke="#1E2A3D" strokeWidth={10}
          strokeDasharray={`${arc} ${circumference - arc}`}
          strokeDashoffset={0}
          strokeLinecap="round"
          transform={`rotate(${startAngle} ${cx} ${cy})`}
        />
        <circle cx={cx} cy={cy} r={r}
          fill="none" stroke={color} strokeWidth={10}
          strokeDasharray={`${pct * arc} ${circumference - pct * arc}`}
          strokeDashoffset={0}
          strokeLinecap="round"
          transform={`rotate(${startAngle} ${cx} ${cy})`}
          style={{ transition: 'stroke-dasharray 0.6s ease' }}
        />
        <text x={cx} y={cy - 4} textAnchor="middle" fill="#EEF1F6" fontSize={18} fontWeight={600} fontFamily="Space Grotesk">
          {typeof value === 'number' ? value.toFixed(value < 10 ? 2 : 0) : value}
        </text>
        <text x={cx} y={cy + 14} textAnchor="middle" fill="#7C879A" fontSize={9}>
          {unit}
        </text>
      </svg>
      <div className="label text-center mt-1">{label}</div>
    </div>
  )
}

/* ── Metric ticker ── */
function Ticker({ label, value, delta, color }) {
  return (
    <div className="panel p-4">
      <div className="label mb-1">{label}</div>
      <div className="font-display text-2xl font-semibold" style={{ color }}>{value}</div>
      {delta !== undefined && (
        <div className={`text-xs mt-1 ${delta >= 0 ? 'text-cipher-400' : 'text-rose-400'}`}>
          {delta >= 0 ? '▲' : '▼'} {Math.abs(delta).toFixed(2)} vs last run
        </div>
      )}
    </div>
  )
}

export default function Monitor() {
  const { user, isAdmin } = useAuth()
  const [experiments, setExperiments] = useState([])
  const [metrics, setMetrics]         = useState([])
  const [privacy, setPrivacy]         = useState([])
  const [rounds, setRounds]           = useState([])
  const [timeSeries, setTimeSeries]   = useState([])
  const [loading, setLoading]         = useState(true)
  const intervalRef = useRef(null)

  const fetchAll = async () => {
    const expQ = supabase.from('experiments').select('*').order('created_at', { ascending: false }).limit(50)
    const { data: exps } = isAdmin ? await expQ : await expQ.eq('user_id', user.id)
    if (!exps?.length) { setLoading(false); return }

    const ids = exps.map(e => e.id)
    const [{ data: m }, { data: p }, { data: r }] = await Promise.all([
      supabase.from('metrics').select('*').in('experiment_id', ids),
      supabase.from('privacy_budget').select('*').in('experiment_id', ids).order('created_at'),
      supabase.from('rounds').select('*').in('experiment_id', ids).order('created_at').limit(400),
    ])
    setExperiments(exps)
    setMetrics(m || [])
    setPrivacy(p || [])
    setRounds(r || [])

    // Build a 20-point pseudo time-series bucketed by experiment creation time
    const sorted = [...exps].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    const ts = sorted.map((e, i) => {
      const met = (m || []).find(mm => mm.experiment_id === e.id)
      return {
        t: i + 1,
        label: new Date(e.created_at).toLocaleDateString(),
        accuracy: met ? +(met.accuracy * 100).toFixed(2) : null,
        f1: met ? +(met.f1 * 100).toFixed(2) : null,
        auc: met ? +(met.auc * 100).toFixed(2) : null,
      }
    })
    setTimeSeries(ts)
    setLoading(false)
  }

  useEffect(() => {
    if (!user) return
    fetchAll()
    intervalRef.current = setInterval(fetchAll, 30_000) // poll every 30s like Prometheus
    return () => clearInterval(intervalRef.current)
  }, [user, isAdmin])

  /* ── derived ── */
  const completed = experiments.filter(e => e.status === 'completed')
  const running   = experiments.filter(e => e.status === 'running')
  const failed    = experiments.filter(e => e.status === 'failed')

  const avgAcc = metrics.length ? metrics.reduce((s, m) => s + m.accuracy, 0) / metrics.length : 0
  const bestAcc = metrics.length ? Math.max(...metrics.map(m => m.accuracy)) : 0
  const avgF1  = metrics.length ? metrics.reduce((s, m) => s + m.f1, 0) / metrics.length : 0
  const avgAuc = metrics.length ? metrics.reduce((s, m) => s + m.auc, 0) / metrics.length : 0
  const latestEps = privacy.length ? privacy[privacy.length - 1]?.epsilon : null
  const totalRounds = rounds.length

  // algo distribution
  const algoDist = Object.entries(ALGORITHMS).map(([k, v]) => ({
    name: v.label,
    count: experiments.filter(e => e.algorithm === k).length,
    color: v.color,
  })).filter(a => a.count > 0)

  // accuracy by algo
  const accByAlgo = Object.entries(ALGORITHMS).map(([k, v]) => {
    const ms = metrics.filter(m => {
      const exp = experiments.find(e => e.id === m.experiment_id)
      return exp?.algorithm === k
    })
    return ms.length ? { name: v.label, accuracy: +(ms.reduce((s,m)=>s+m.accuracy,0)/ms.length*100).toFixed(1), color: v.color } : null
  }).filter(Boolean)

  // running loss tail
  const lossTail = rounds.slice(-60).map((r, i) => ({
    i,
    loss: +r.loss.toFixed(4),
  }))

  if (loading) {
    return <div className="text-mist-500 text-sm p-4">Loading metrics…</div>
  }

  if (!experiments.length) {
    return (
      <div className="panel p-10 text-center text-sm text-mist-500">
        No experiments yet. Run a training job to see live metrics here.
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* header */}
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-cipher-400 font-mono text-lg">⬡</span>
            <h1 className="text-2xl font-semibold">Metrics Monitor</h1>
            <span className="badge border-cipher-500/30 text-cipher-400 bg-cipher-500/10 ml-1">Prometheus-style</span>
          </div>
          <p className="text-mist-500 text-sm">Live aggregated metrics across all training runs. Auto-refreshes every 30 s.</p>
        </div>
        <button onClick={fetchAll} className="btn-ghost text-xs">↻ Refresh</button>
      </div>

      {/* gauges row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <Gauge value={completed.length} max={experiments.length} label="Completed runs" color="#4FE3C1" unit="runs" />
        <Gauge value={bestAcc * 100}    max={100}                label="Best accuracy"  color="#6C7CFF" unit="%" />
        <Gauge value={avgAcc * 100}     max={100}                label="Avg accuracy"   color="#6C7CFF" unit="%" />
        <Gauge value={avgF1 * 100}      max={100}                label="Avg F1"         color="#8B95FF" unit="%" />
        <Gauge value={avgAuc * 100}     max={100}                label="Avg AUC"        color="#F2A94E" unit="%" />
        <Gauge value={latestEps ?? 0}   max={10}                 label="Latest ε spent" color="#F0618C" unit="ε" />
      </div>

      {/* ticker row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Ticker label="Total experiments"  value={experiments.length} color="#8B95FF" />
        <Ticker label="Running now"        value={running.length}     color="#F2A94E" />
        <Ticker label="Failed"             value={failed.length}      color="#F0618C" />
        <Ticker label="Total rounds stored" value={totalRounds.toLocaleString()} color="#4FE3C1" />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* accuracy trend over time */}
        <div className="panel p-6">
          <div className="label mb-3">Accuracy · F1 · AUC trend over experiments</div>
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={timeSeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
              <XAxis dataKey="t" stroke="#4B5566" fontSize={11} />
              <YAxis stroke="#4B5566" fontSize={11} unit="%" domain={[0, 100]} />
              <Tooltip contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }}
                formatter={(v, n) => [`${v?.toFixed?.(1) ?? v}%`, n]} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Area type="monotone" dataKey="accuracy" stroke="#6C7CFF" fill="#6C7CFF22" strokeWidth={2} name="Accuracy" connectNulls />
              <Area type="monotone" dataKey="f1"       stroke="#4FE3C1" fill="#4FE3C122" strokeWidth={2} name="F1" connectNulls />
              <Area type="monotone" dataKey="auc"      stroke="#F2A94E" fill="#F2A94E22" strokeWidth={2} name="AUC" connectNulls />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* accuracy by algorithm */}
        <div className="panel p-6">
          <div className="label mb-3">Mean accuracy by algorithm</div>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={accByAlgo} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" horizontal={false} />
              <XAxis type="number" stroke="#4B5566" fontSize={11} unit="%" domain={[0,100]} />
              <YAxis dataKey="name" type="category" stroke="#4B5566" fontSize={10} width={90} />
              <Tooltip contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }}
                formatter={v => [`${v}%`, 'Accuracy']} />
              <Bar dataKey="accuracy" radius={[0, 6, 6, 0]}>
                {accByAlgo.map((entry, i) => (
                  <rect key={i} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* loss tail */}
        {lossTail.length > 0 && (
          <div className="panel p-6">
            <div className="label mb-3">Loss tail — last {lossTail.length} round snapshots (all runs)</div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={lossTail}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
                <XAxis dataKey="i" stroke="#4B5566" fontSize={11} />
                <YAxis stroke="#4B5566" fontSize={11} />
                <Tooltip contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }} />
                <Line type="monotone" dataKey="loss" stroke="#F0618C" strokeWidth={1.5} dot={false} name="Loss" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* algorithm distribution */}
        {algoDist.length > 0 && (
          <div className="panel p-6">
            <div className="label mb-3">Algorithm usage distribution</div>
            <div className="space-y-3 mt-4">
              {algoDist.map(a => (
                <div key={a.name} className="flex items-center gap-3">
                  <span className="text-xs text-mist-400 w-28 shrink-0">{a.name}</span>
                  <div className="flex-1 h-2 rounded-full bg-ink-700">
                    <div className="h-full rounded-full transition-all" style={{
                      width: `${(a.count / experiments.length) * 100}%`,
                      background: a.color
                    }} />
                  </div>
                  <span className="font-mono text-xs text-mist-300 w-6 text-right">{a.count}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* privacy budget table */}
      {privacy.length > 0 && (
        <div className="panel p-6">
          <div className="label mb-3">Privacy budget log — DP-SGD runs</div>
          <div className="overflow-x-auto scrollbar-thin max-h-48">
            <table className="data-table">
              <thead><tr><th>Experiment</th><th>Round</th><th>ε (epsilon)</th><th>δ (delta)</th><th>Recorded</th></tr></thead>
              <tbody>
                {privacy.slice(-30).reverse().map(p => (
                  <tr key={p.id}>
                    <td className="font-mono text-xs">{p.experiment_id.slice(0,10)}…</td>
                    <td>{p.round_num}</td>
                    <td className="font-mono text-amber-400">{p.epsilon.toFixed(4)}</td>
                    <td className="font-mono text-mist-500">{p.delta}</td>
                    <td className="text-mist-500">{new Date(p.created_at).toLocaleTimeString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
