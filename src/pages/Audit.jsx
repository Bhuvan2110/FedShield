import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export default function Audit() {
  const [logs, setLogs] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200).then(({ data }) => {
      setLogs(data || [])
      setLoading(false)
    })
  }, [])

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold mb-1">Audit log</h1>
        <p className="text-mist-500 text-sm">Immutable, insert-only trail of security-relevant events across the platform.</p>
      </div>
      <div className="panel p-6">
        {loading ? (
          <div className="text-sm text-mist-500">Loading…</div>
        ) : logs.length === 0 ? (
          <div className="text-sm text-mist-500 text-center py-8">No events recorded yet.</div>
        ) : (
          <table className="data-table">
            <thead><tr><th>Action</th><th>Resource</th><th>User</th><th>Timestamp</th></tr></thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td><span className="badge border-signal-500/30 text-signal-400">{l.action}</span></td>
                  <td className="font-mono text-xs">{l.resource || '—'}</td>
                  <td className="font-mono text-xs text-mist-500">{l.user_id?.slice(0, 8)}…</td>
                  <td className="text-mist-500">{new Date(l.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
