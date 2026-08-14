import { useEffect, useMemo, useState } from 'react'
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { ALGORITHMS } from '../lib/fl/algorithms'

export default function Compare() {
  const { user, isAdmin } = useAuth()
  const [experiments, setExperiments] = useState([])
  const [metrics, setMetrics] = useState([])
  const [privacy, setPrivacy] = useState([])
  const [rounds, setRounds] = useState({})
  const [selected, setSelected] = useState(new Set())
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user) return
    ;(async () => {
      setLoading(true)
      const expQuery = supabase.from('experiments').select('*').eq('status', 'completed').order('created_at', { ascending: false })
      const { data: exps } = isAdmin ? await expQuery : await expQuery.eq('user_id', user.id)
      setExperiments(exps || [])
      if (exps?.length) {
        const ids = exps.map((e) => e.id)
        const { data: m } = await supabase.from('metrics').select('*').in('experiment_id', ids)
        setMetrics(m || [])
        const { data: p } = await supabase.from('privacy_budget').select('*').in('experiment_id', ids).order('round_num')
        setPrivacy(p || [])
        setSelected(new Set(ids.slice(0, 4)))
      }
      setLoading(false)
    })()
  }, [user, isAdmin])

  useEffect(() => {
    const toFetch = [...selected].filter((id) => !rounds[id])
    if (!toFetch.length) return
    ;(async () => {
      const { data } = await supabase.from('rounds').select('*').in('experiment_id', toFetch).order('round_num')
      const grouped = { ...rounds }
      toFetch.forEach((id) => { grouped[id] = (data || []).filter((r) => r.experiment_id === id) })
      setRounds(grouped)
    })()
  }, [selected])

  const barData = useMemo(() => {
    return experiments
      .filter((e) => selected.has(e.id))
      .map((e) => {
        const m = metrics.find((mm) => mm.experiment_id === e.id)
        return {
          name: ALGORITHMS[e.algorithm]?.label || e.algorithm,
          accuracy: m ? +(m.accuracy * 100).toFixed(1) : 0,
          f1: m ? +(m.f1 * 100).toFixed(1) : 0,
          auc: m ? +(m.auc * 100).toFixed(1) : 0,
        }
      })
  }, [experiments, metrics, selected])

  const convergenceData = useMemo(() => {
    const maxRounds = Math.max(0, ...Object.values(rounds).map((r) => r.length))
    return Array.from({ length: maxRounds }, (_, i) => {
      const point = { round: i + 1 }
      experiments.filter((e) => selected.has(e.id)).forEach((e) => {
        const r = rounds[e.id]?.[i]
        if (r) point[e.algorithm] = +r.loss.toFixed(4)
      })
      return point
    })
  }, [rounds, experiments, selected])

  const toggle = (id) => {
    setSelected((s) => {
      const next = new Set(s)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  if (loading) return <div className="text-mist-500 text-sm">Loading comparison data…</div>

  if (!experiments.length) {
    return (
      <div className="panel p-10 text-center">
        <p className="text-mist-500 text-sm">No completed experiments yet. Head to <span className="text-signal-400">Train</span> to run one.</p>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold mb-1">Compare</h1>
        <p className="text-mist-500 text-sm">{isAdmin ? 'All researchers’ completed runs.' : 'Your completed runs.'} Select up to a handful to overlay.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {experiments.map((e) => (
          <button
            key={e.id}
            onClick={() => toggle(e.id)}
            className={`badge cursor-pointer ${selected.has(e.id) ? 'border-signal-500/40 text-signal-400 bg-signal-500/10' : 'border-ink-600 text-mist-500'}`}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: ALGORITHMS[e.algorithm]?.color }} />
            {ALGORITHMS[e.algorithm]?.label} · {new Date(e.created_at).toLocaleDateString()}
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="panel p-6">
          <h2 className="text-base font-semibold mb-4">Accuracy · F1 · AUC</h2>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={barData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
              <XAxis dataKey="name" stroke="#4B5566" fontSize={11} />
              <YAxis stroke="#4B5566" fontSize={11} unit="%" />
              <Tooltip contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="accuracy" fill="#6C7CFF" radius={[6, 6, 0, 0]} />
              <Bar dataKey="f1" fill="#4FE3C1" radius={[6, 6, 0, 0]} />
              <Bar dataKey="auc" fill="#F2A94E" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="panel p-6">
          <h2 className="text-base font-semibold mb-4">Convergence (loss) overlay</h2>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={convergenceData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
              <XAxis dataKey="round" stroke="#4B5566" fontSize={11} />
              <YAxis stroke="#4B5566" fontSize={11} />
              <Tooltip contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {[...selected].map((id) => {
                const exp = experiments.find((e) => e.id === id)
                if (!exp) return null
                return <Line key={id} type="monotone" dataKey={exp.algorithm} data={convergenceData} stroke={ALGORITHMS[exp.algorithm]?.color} strokeWidth={2} dot={false} name={ALGORITHMS[exp.algorithm]?.label} connectNulls />
              })}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {privacy.length > 0 && (
        <div className="panel p-6">
          <h2 className="text-base font-semibold mb-1">Privacy–utility trade-off</h2>
          <p className="text-xs text-mist-500 mb-4">Epsilon spent (DP-SGD runs) vs. accuracy at the same round.</p>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={privacy.filter((p) => selected.has(p.experiment_id))}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
              <XAxis dataKey="round_num" stroke="#4B5566" fontSize={11} />
              <YAxis stroke="#4B5566" fontSize={11} />
              <Tooltip contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }} />
              <Line type="monotone" dataKey="epsilon" stroke="#F2A94E" strokeWidth={2} dot={false} name="ε" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="panel p-6">
        <h2 className="text-base font-semibold mb-4">Full comparison table</h2>
        <table className="data-table">
          <thead><tr><th>Algorithm</th><th>Accuracy</th><th>F1</th><th>AUC</th><th>Precision</th><th>Recall</th><th>Ran</th></tr></thead>
          <tbody>
            {experiments.map((e) => {
              const m = metrics.find((mm) => mm.experiment_id === e.id)
              return (
                <tr key={e.id}>
                  <td className="font-medium" style={{ color: ALGORITHMS[e.algorithm]?.color }}>{ALGORITHMS[e.algorithm]?.label}</td>
                  <td>{m ? `${(m.accuracy * 100).toFixed(1)}%` : '—'}</td>
                  <td>{m ? m.f1.toFixed(3) : '—'}</td>
                  <td>{m ? m.auc.toFixed(3) : '—'}</td>
                  <td>{m ? m.precision_score.toFixed(3) : '—'}</td>
                  <td>{m ? m.recall.toFixed(3) : '—'}</td>
                  <td className="text-mist-500">{new Date(e.created_at).toLocaleString()}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
