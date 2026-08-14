import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import StatCard from '../components/StatCard'
import EncryptionBadge from '../components/EncryptionBadge'
import { ALGORITHMS } from '../lib/fl/algorithms'

export default function Dashboard() {
  const { user, profile } = useAuth()
  const [stats, setStats] = useState({ datasets: 0, experiments: 0, bestAcc: null, epsilon: null })
  const [recent, setRecent] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      const [{ count: dsCount }, { data: exps }, { data: metrics }, { data: budget }] = await Promise.all([
        supabase.from('datasets').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
        supabase.from('experiments').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(6),
        supabase.from('metrics').select('accuracy, experiment_id'),
        supabase.from('privacy_budget').select('epsilon').order('round_num', { ascending: false }).limit(1),
      ])
      if (cancelled) return
      const bestAcc = metrics?.length ? Math.max(...metrics.map((m) => m.accuracy || 0)) : null
      setStats({
        datasets: dsCount || 0,
        experiments: exps?.length || 0,
        bestAcc,
        epsilon: budget?.[0]?.epsilon ?? null,
      })
      setRecent(exps || [])
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [user])

  return (
    <div className="space-y-8">
      <div className="panel panel-glow p-8 relative overflow-hidden">
        <div className="absolute right-0 top-0 h-full w-1/2 opacity-60 pointer-events-none">
          <ClientAggregatorArt />
        </div>
        <div className="relative max-w-lg">
          <div className="badge border-signal-500/30 text-signal-400 bg-signal-500/10 mb-4">Welcome back</div>
          <h1 className="text-2xl font-semibold mb-2">{profile?.role === 'super_admin' ? 'Super Admin workspace' : 'Research workspace'}</h1>
          <p className="text-mist-500 text-sm leading-relaxed mb-6">
            Train FedAvg, FedProx, SCAFFOLD, or a differentially-private baseline against a Central model —
            every gradient stays encrypted end-to-end, every round lands in Supabase in real time.
          </p>
          <div className="flex gap-3">
            <Link to="/train" className="btn-primary">Start a training run</Link>
            <Link to="/datasets" className="btn-ghost">Manage datasets</Link>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard label="Datasets" value={loading ? '—' : stats.datasets} sub="uploaded or synthetic" accent="signal" />
        <StatCard label="Experiments run" value={loading ? '—' : stats.experiments} sub="across 5 algorithms" accent="signal" />
        <StatCard label="Best accuracy" value={loading || stats.bestAcc === null ? '—' : `${(stats.bestAcc * 100).toFixed(1)}%`} sub="highest recorded" accent="cipher" />
        <StatCard label="Privacy spent (ε)" value={loading || stats.epsilon === null ? '—' : stats.epsilon.toFixed(2)} sub="latest DP-SGD run" accent="amber" />
      </div>

      <div className="panel p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold">Recent experiments</h2>
          <EncryptionBadge />
        </div>
        {recent.length === 0 ? (
          <div className="text-sm text-mist-500 py-8 text-center">
            No experiments yet. <Link to="/train" className="text-signal-400 hover:text-signal-300">Run your first training job</Link> to see it here.
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr><th>Algorithm</th><th>Status</th><th>Started</th><th></th></tr>
            </thead>
            <tbody>
              {recent.map((e) => (
                <tr key={e.id}>
                  <td className="font-medium" style={{ color: ALGORITHMS[e.algorithm]?.color }}>{ALGORITHMS[e.algorithm]?.label || e.algorithm}</td>
                  <td>
                    <span className={`badge ${e.status === 'completed' ? 'border-cipher-500/30 text-cipher-400' : e.status === 'running' ? 'border-amber-500/30 text-amber-400' : 'border-mist-700 text-mist-500'}`}>
                      {e.status}
                    </span>
                  </td>
                  <td className="text-mist-500">{new Date(e.created_at).toLocaleString()}</td>
                  <td><Link to="/compare" className="text-signal-400 hover:text-signal-300 text-xs">view →</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function ClientAggregatorArt() {
  const clients = [0, 1, 2, 3]
  return (
    <svg viewBox="0 0 300 220" className="h-full w-full">
      <circle cx="230" cy="110" r="26" fill="none" stroke="#6C7CFF" strokeWidth="1.5" opacity="0.7" />
      <text x="230" y="115" textAnchor="middle" fontSize="16" fill="#8B95FF">🔒</text>
      {clients.map((i) => {
        const y = 30 + i * 55
        return (
          <g key={i}>
            <rect x="20" y={y - 12} width="24" height="24" rx="6" fill="#111827" stroke="#1E2A3D" />
            <line x1="44" y1={y} x2="204" y2="110" stroke="#1E2A3D" strokeWidth="1.5" />
            <circle r="3" fill="#4FE3C1">
              <animateMotion dur={`${2.2 + i * 0.3}s`} repeatCount="indefinite" path={`M44,${y} L204,110`} />
            </circle>
          </g>
        )
      })}
    </svg>
  )
}
