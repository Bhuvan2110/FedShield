import { useEffect, useMemo, useState } from 'react'
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, Cell } from 'recharts'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { ALGORITHMS } from '../lib/fl/algorithms'

export default function Compare() {
  const { user, isAdmin } = useAuth()
  const [experiments, setExperiments] = useState([])
  const [metrics, setMetrics]         = useState([])
  const [privacy, setPrivacy]         = useState([])
  const [rounds, setRounds]           = useState({})
  const [selected, setSelected]       = useState(new Set())
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState('')

  /* ── fetch all completed experiments + their metrics ── */
  useEffect(() => {
    if (!user) return
    ;(async () => {
      try {
        setLoading(true)
        setError('')
        const q = supabase
          .from('experiments')
          .select('*')
          .eq('status', 'completed')
          .order('created_at', { ascending: false })

        const { data: exps, error: expErr } = isAdmin
          ? await q
          : await q.eq('user_id', user.id)

        if (expErr) throw expErr

        setExperiments(exps || [])

        if (exps && exps.length) {
          const ids = exps.map(e => e.id)

          const [{ data: m, error: mErr }, { data: p, error: pErr }] = await Promise.all([
            supabase.from('metrics').select('*').in('experiment_id', ids),
            supabase.from('privacy_budget').select('*').in('experiment_id', ids).order('round_num'),
          ])

          if (mErr) throw mErr
          setMetrics(m || [])
          setPrivacy(p || [])
          setSelected(new Set((exps || []).slice(0, 4).map(e => e.id)))
        }
      } catch (e) {
        setError(e.message || 'Failed to load experiments')
      } finally {
        setLoading(false)
      }
    })()
  }, [user, isAdmin])

  /* ── lazy-fetch round data per selected experiment ── */
  useEffect(() => {
    const toFetch = [...selected].filter(id => !rounds[id])
    if (!toFetch.length) return
    ;(async () => {
      const { data } = await supabase
        .from('rounds')
        .select('*')
        .in('experiment_id', toFetch)
        .order('round_num')
      const grouped = { ...rounds }
      toFetch.forEach(id => {
        grouped[id] = (data || []).filter(r => r.experiment_id === id)
      })
      setRounds(grouped)
    })()
  }, [selected])

  /* ── bar chart data: accuracy / f1 / auc per selected algo ── */
  const barData = useMemo(() => {
    return experiments
      .filter(e => selected.has(e.id))
      .map(e => {
        const m = metrics.find(mm => mm.experiment_id === e.id)
        return {
          name:     ALGORITHMS[e.algorithm]?.label || e.algorithm,
          accuracy: m ? +(m.accuracy  * 100).toFixed(1) : 0,
          f1:       m ? +(m.f1        * 100).toFixed(1) : 0,
          auc:      m ? +(m.auc       * 100).toFixed(1) : 0,
          color:    ALGORITHMS[e.algorithm]?.color || '#6C7CFF',
        }
      })
  }, [experiments, metrics, selected])

  /* ── convergence overlay: one key per algorithm, max rounds ── */
  const convergenceData = useMemo(() => {
    const maxLen = Math.max(0, ...Object.values(rounds).map(r => r.length))
    return Array.from({ length: maxLen }, (_, i) => {
      const point = { round: i + 1 }
      experiments
        .filter(e => selected.has(e.id))
        .forEach(e => {
          const r = rounds[e.id]?.[i]
          if (r) point[`${e.algorithm}_${e.id.slice(0, 6)}`] = +r.loss.toFixed(4)
        })
      return point
    })
  }, [rounds, experiments, selected])

  const toggle = id => {
    setSelected(s => {
      const next = new Set(s)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  /* ── render ── */
  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-mist-500 text-sm">
        Loading comparison data...
      </div>
    )
  }

  if (error) {
    return (
      <div className="panel p-6 text-rose-400 text-sm">
        Error: {error}
      </div>
    )
  }

  if (!experiments.length) {
    return (
      <div className="panel p-10 text-center">
        <p className="text-mist-500 text-sm">
          No completed experiments yet. Head to{' '}
          <span className="text-signal-400">Train</span> to run one.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* header */}
      <div>
        <h1 className="text-2xl font-semibold mb-1">Compare</h1>
        <p className="text-mist-500 text-sm">
          {isAdmin ? "All researchers' completed runs." : 'Your completed runs.'}
          {' '}Toggle runs below to overlay them.
        </p>
      </div>

      {/* run selector badges */}
      <div className="flex flex-wrap gap-2">
        {experiments.map(e => (
          <button
            key={e.id}
            onClick={() => toggle(e.id)}
            className={`badge cursor-pointer transition ${
              selected.has(e.id)
                ? 'border-signal-500/40 text-signal-400 bg-signal-500/10'
                : 'border-ink-600 text-mist-500 hover:border-ink-500'
            }`}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: ALGORITHMS[e.algorithm]?.color }}
            />
            {ALGORITHMS[e.algorithm]?.label} &middot; {new Date(e.created_at).toLocaleDateString()}
          </button>
        ))}
      </div>

      {selected.size === 0 && (
        <div className="panel p-6 text-sm text-mist-500 text-center">
          Select at least one run above to see charts.
        </div>
      )}

      {selected.size > 0 && (
        <div className="grid lg:grid-cols-2 gap-6">
          {/* bar chart */}
          <div className="panel p-6">
            <h2 className="text-base font-semibold mb-4">Accuracy · F1 · AUC</h2>
            {barData.length === 0 ? (
              <div className="text-mist-500 text-sm text-center py-12">No metric data yet</div>
            ) : (
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={barData} margin={{ top: 4, right: 4, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
                  <XAxis dataKey="name" stroke="#4B5566" fontSize={11} />
                  <YAxis stroke="#4B5566" fontSize={11} unit="%" domain={[0, 100]} />
                  <Tooltip
                    contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }}
                    formatter={v => `${v}%`}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="accuracy" fill="#6C7CFF" radius={[6, 6, 0, 0]} name="Accuracy" />
                  <Bar dataKey="f1"       fill="#4FE3C1" radius={[6, 6, 0, 0]} name="F1" />
                  <Bar dataKey="auc"      fill="#F2A94E" radius={[6, 6, 0, 0]} name="AUC" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* convergence overlay */}
          <div className="panel p-6">
            <h2 className="text-base font-semibold mb-4">Convergence (loss) overlay</h2>
            {convergenceData.length === 0 ? (
              <div className="text-mist-500 text-sm text-center py-12">No round data yet</div>
            ) : (
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={convergenceData} margin={{ top: 4, right: 4, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
                  <XAxis dataKey="round" stroke="#4B5566" fontSize={11} />
                  <YAxis stroke="#4B5566" fontSize={11} />
                  <Tooltip
                    contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {experiments
                    .filter(e => selected.has(e.id))
                    .map(e => (
                      <Line
                        key={e.id}
                        type="monotone"
                        dataKey={`${e.algorithm}_${e.id.slice(0, 6)}`}
                        stroke={ALGORITHMS[e.algorithm]?.color}
                        strokeWidth={2}
                        dot={false}
                        name={`${ALGORITHMS[e.algorithm]?.label} (${e.id.slice(0, 6)})`}
                        connectNulls
                      />
                    ))}
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      )}

      {/* privacy budget overlay — only shown if DP-SGD runs are selected */}
      {privacy.filter(p => selected.has(p.experiment_id)).length > 0 && (
        <div className="panel p-6">
          <h2 className="text-base font-semibold mb-1">Privacy budget (&#949;) over rounds</h2>
          <p className="text-xs text-mist-500 mb-4">
            Approximate Gaussian-mechanism composition bound for DP-SGD runs.
          </p>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={privacy.filter(p => selected.has(p.experiment_id))}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E2A3D" />
              <XAxis dataKey="round_num" stroke="#4B5566" fontSize={11} />
              <YAxis stroke="#4B5566" fontSize={11} />
              <Tooltip
                contentStyle={{ background: '#111827', border: '1px solid #1E2A3D', borderRadius: 12, fontSize: 12 }}
              />
              <Line type="monotone" dataKey="epsilon" stroke="#F2A94E" strokeWidth={2} dot={false} name="epsilon" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* full comparison table */}
      <div className="panel p-6">
        <h2 className="text-base font-semibold mb-4">Full comparison table</h2>
        <div className="overflow-x-auto scrollbar-thin">
          <table className="data-table">
            <thead>
              <tr>
                <th>Algorithm</th>
                <th>Accuracy</th>
                <th>F1</th>
                <th>AUC</th>
                <th>Precision</th>
                <th>Recall</th>
                <th>Rounds</th>
                <th>LR</th>
                <th>Ran</th>
              </tr>
            </thead>
            <tbody>
              {experiments.map(e => {
                const m = metrics.find(mm => mm.experiment_id === e.id)
                const isSel = selected.has(e.id)
                return (
                  <tr
                    key={e.id}
                    onClick={() => toggle(e.id)}
                    className={`cursor-pointer transition ${isSel ? '' : 'opacity-50'}`}
                  >
                    <td
                      className="font-medium"
                      style={{ color: ALGORITHMS[e.algorithm]?.color }}
                    >
                      {ALGORITHMS[e.algorithm]?.label}
                    </td>
                    <td>{m ? `${(m.accuracy  * 100).toFixed(1)}%` : '—'}</td>
                    <td>{m ? m.f1.toFixed(3)              : '—'}</td>
                    <td>{m ? m.auc.toFixed(3)             : '—'}</td>
                    <td>{m ? m.precision_score.toFixed(3) : '—'}</td>
                    <td>{m ? m.recall.toFixed(3)          : '—'}</td>
                    <td className="font-mono">{e.config?.rounds ?? '—'}</td>
                    <td className="font-mono">{e.config?.lr    ?? '—'}</td>
                    <td className="text-mist-500">{new Date(e.created_at).toLocaleString()}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
